import {permissionScope} from './permission-scopes.mjs';
import {BrowserSession,AocBrowserSession,SystemsCheckBrowserSession,LocalOllamaSession} from './browser-session.mjs';
import {LeetCodeClient} from './client.mjs';
import {AocClient} from './aoc-client.mjs';
import {SystemsCheckClient} from './systemscheck-client.mjs';
import {Bridge,checkSender} from './bridge.mjs';
import {JudgeHeaders} from './judge-headers.mjs';
import {createAcpRelay} from './acp-relay.mjs';

const firefox=chrome.runtime.getURL('/').startsWith('moz-extension:');
const lazyNetRequest={
  updateSessionRules:async details=>{
    if(!chrome.declarativeNetRequest?.updateSessionRules)throw Object.assign(new Error('Missing declarativeNetRequestWithHostAccess optional permission'),{code:'MISSING_PERMISSION',missingPermission:'declarativeNetRequestWithHostAccess'});
    return chrome.declarativeNetRequest.updateSessionRules(details);
  }
};
const lazyCookies={
  isAvailable:()=>Boolean(chrome.cookies?.get),
  get:async details=>{
    if(!chrome.cookies?.get)return null;
    return chrome.cookies.get(details);
  }
};

const judgeHeaders=new JudgeHeaders({netRequest:lazyNetRequest,extensionId:new URL(chrome.runtime.getURL('/')).hostname});
const session=new BrowserSession({cookies:lazyCookies,judgeHeaders});
const aocSession=new AocBrowserSession({cookies:lazyCookies,judgeHeaders});
const scSession=new SystemsCheckBrowserSession({cookies:lazyCookies,judgeHeaders});
const localLlmSession=new LocalOllamaSession({judgeHeaders});
const bridge=new Bridge({
  client:new LeetCodeClient(session),
  aocClient:new AocClient(aocSession),
  scClient:new SystemsCheckClient(scSession),
  localLlmSession,
  storage:chrome.storage.local,
  windows:chrome.windows,
  tabs:chrome.tabs
});
const acpRelay=createAcpRelay({
  checkSender,
  connectNative:name=>{
    if(!chrome.runtime.connectNative)throw new Error('Grant nativeMessaging permission in extension settings before starting local companion.');
    return chrome.runtime.connectNative(name);
  },
  getLastError:()=>chrome.runtime.lastError?.message||null
});

chrome.runtime.onInstalled.addListener(({reason}) => {
  if (reason === 'install') void chrome.runtime.openOptionsPage();
});

async function capabilityFlags(){
  const contains=async query=>{try{return await chrome.permissions.contains(query);}catch{return false;}};
  const manifest=chrome.runtime.getManifest();
  return {
    version:manifest.version,
    hasCsrfCookie:await session.hasCsrfCookie(),
    hasAocSessionCookie:await aocSession.hasSessionCookie(),
    hasSystemsCheckSessionCookie:await scSession.hasSessionCookie(),
    leetcodePermission:await contains(permissionScope('leetcode',manifest)),
    aocPermission:await contains(permissionScope('aoc',manifest)),
    systemsCheckPermission:await contains(permissionScope('systemscheck',manifest)),
    localOllamaPermission:await contains(permissionScope('ollama',manifest)),
    judgeHeaderPermission:await contains({permissions:['declarativeNetRequestWithHostAccess']}),
    acpRelay:!firefox,
    nativeMessagingPermission:await contains({permissions:['nativeMessaging']})
  };
}

let cookieListenerAttached=false;
function attachCookieListener(){
  if(cookieListenerAttached||!chrome.cookies?.onChanged?.addListener)return;
  cookieListenerAttached=true;
  chrome.cookies.onChanged.addListener(changeInfo=>{
    // Inspect cookie name and removal flag only; never read or store session values.
    if(!changeInfo.removed&&changeInfo.cookie?.name==='LEETCODE_SESSION'&&changeInfo.cookie?.domain?.endsWith('leetcode.com')){
      void bridge.onSessionCookieDetected().catch(()=>{});
    }
    if(!changeInfo.removed&&changeInfo.cookie?.name==='session'&&changeInfo.cookie?.domain?.endsWith('adventofcode.com')){
      void bridge.onAocSessionCookieDetected().catch(()=>{});
    }
    if(!changeInfo.removed&&changeInfo.cookie?.name==='session'&&changeInfo.cookie?.domain?.endsWith('systemscheck.dev')){
      void bridge.onSystemsCheckSessionCookieDetected().catch(()=>{});
    }
  });
}
attachCookieListener();
chrome.permissions?.onAdded?.addListener(()=>attachCookieListener());
if(!firefox)chrome.runtime.onConnectExternal.addListener(acpRelay.onConnectExternal);

function reply(message,sender,sendResponse){
  if(message?.op==='checkStoreUpdate')return false;
  if(message?.protocol===1&&['extensionInfo','openOptions'].includes(message.op)){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    const run=async()=>{
      if(message.op==='openOptions'){
        const tab=message.args?.tab;
        if(tab==='sites'||tab==='local-ai'){
          await chrome.storage?.local?.set?.({setupTab:tab,setupTabAt:Date.now()});
        }
        await chrome.runtime.openOptionsPage();
        return {};
      }
      const info=await chrome.management.getSelf();
      return {
        version:chrome.runtime.getManifest().version,
        installType:info.installType,
      };
    };
    run().then(data=>sendResponse({ok:true,data})).catch(()=>sendResponse({ok:false,error:'Could not manage the extension',errorCode:'EXTENSION_ACTION_FAILED'}));
    return true;
  }
  if(message?.protocol===1&&message.op==='permissionsStatus'){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    capabilityFlags().then(data=>sendResponse({ok:true,data})).catch(()=>sendResponse({ok:false,error:'Could not inspect permissions',errorCode:'PERMISSIONS_ERROR'}));
    return true;
  }
  if(message?.protocol===1&&message.op==='requestPermissions'){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    if(firefox){sendResponse({ok:false,error:'Grant access in extension options',errorCode:'PERMISSION_DENIED'});return false;}
    const scope=permissionScope(message.args?.scope, chrome.runtime.getManifest());
    if(!scope){sendResponse({ok:false,error:'Unsupported permission scope',errorCode:'INVALID_SCOPE'});return false;}
    chrome.permissions.request(scope).then(async granted=>{
      if(granted)attachCookieListener();
      sendResponse({ok:true,data:{granted,capabilities:await capabilityFlags()}});
    }).catch(err=>sendResponse({ok:false,error:err?.message||'Permission request denied or requires user gesture',errorCode:'PERMISSION_DENIED'}));
    return true;
  }
  if(message?.protocol===1&&['diagnostics','judgeDiagnostics'].includes(message.op)){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    (async()=>({...(await capabilityFlags()),requests:await (message.op==='judgeDiagnostics'?session.judgeDiagnostics():session.diagnostics()),headerCleanupFailed:judgeHeaders.cleanupFailed}))().then(data=>sendResponse({ok:true,data})).catch(()=>sendResponse({ok:false,error:'Could not read extension diagnostics',errorCode:'DIAGNOSTICS_ERROR'}));return true;
  }
  if(message?.protocol===1&&message.op==='localLlmRequest'){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    (async()=>{
      const ollamaScope=permissionScope('ollama',chrome.runtime.getManifest());
      const hasOllamaPerm=await chrome.permissions.contains(ollamaScope).catch(()=>false);
      if(!hasOllamaPerm){
        sendResponse({ok:false,error:'Grant Local Ollama access in Cue2Code Bridge options → Local AI & agents before calling localhost AI endpoints.',errorCode:'LOCAL_LLM_PERMISSION_MISSING'});
        return;
      }
      const data=await bridge.dispatch(message,sender);
      sendResponse({ok:true,data});
    })().catch(error=>sendResponse({ok:false,error:error.message,errorCode:error.code||'BRIDGE_ERROR'}));
    return true;
  }
  bridge.dispatch(message,sender).then(async data=>{
    if(message?.op==='ping'){
      data={...data,...(await capabilityFlags()),...(firefox?{transport:'firefox-extension'}:{})};
    }
    sendResponse({ok:true,data});
  }).catch(error=>sendResponse({ok:false,error:error.message,errorCode:error.code||(/Untrusted/i.test(error.message)?'UNTRUSTED_CALLER':'BRIDGE_ERROR')}));
  return true;
}

if(firefox){
  chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
    if(sender.id!==chrome.runtime.id||message?.type!=='cue2code:bridge-request')return false;
    return reply(message.request,sender,sendResponse);
  });
}else{
  chrome.runtime.onMessageExternal.addListener(reply);
}
