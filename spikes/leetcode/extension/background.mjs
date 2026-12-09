import {BrowserSession,AocBrowserSession} from './browser-session.mjs';
import {LeetCodeClient} from './client.mjs';
import {AocClient} from './aoc-client.mjs';
import {Bridge,checkSender} from './bridge.mjs';
import {JudgeHeaders} from './judge-headers.mjs';
import {createAcpRelay} from './acp-relay.mjs';

const lazyNetRequest={
  updateSessionRules:async details=>{
    if(!chrome.declarativeNetRequest?.updateSessionRules)throw Object.assign(new Error('Missing declarativeNetRequestWithHostAccess optional permission'),{code:'MISSING_PERMISSION',missingPermission:'declarativeNetRequestWithHostAccess'});
    return chrome.declarativeNetRequest.updateSessionRules(details);
  }
};
const lazyCookies={
  get:async details=>{
    if(!chrome.cookies?.get)return null;
    return chrome.cookies.get(details);
  }
};

const judgeHeaders=new JudgeHeaders({netRequest:lazyNetRequest,extensionId:chrome.runtime.id});
const session=new BrowserSession({cookies:lazyCookies,judgeHeaders});
const aocSession=new AocBrowserSession({cookies:lazyCookies,judgeHeaders});
const bridge=new Bridge({client:new LeetCodeClient(session),aocClient:new AocClient(aocSession),storage:chrome.storage.local,windows:chrome.windows,tabs:chrome.tabs});
const acpRelay=createAcpRelay({
  checkSender,
  connectNative:name=>{
    if(!chrome.runtime.connectNative)throw new Error('Grant nativeMessaging permission in extension settings before starting local companion.');
    return chrome.runtime.connectNative(name);
  },
  getLastError:()=>chrome.runtime.lastError?.message||null
});

const PERMISSION_SCOPES={
  leetcode:{permissions:['cookies','declarativeNetRequestWithHostAccess'],origins:['https://leetcode.com/*']},
  aoc:{permissions:['cookies','declarativeNetRequestWithHostAccess'],origins:['https://adventofcode.com/*']},
  nativeMessaging:{permissions:['nativeMessaging']}
};

async function capabilityFlags(){
  const contains=async query=>{try{return await chrome.permissions.contains(query);}catch{return false;}};
  return {
    version:chrome.runtime.getManifest().version,
    hasCsrfCookie:await session.hasCsrfCookie(),
    hasAocSessionCookie:await aocSession.hasSessionCookie(),
    leetcodePermission:await contains({origins:['https://leetcode.com/*'],permissions:['cookies']}),
    aocPermission:await contains({origins:['https://adventofcode.com/*'],permissions:['cookies']}),
    judgeHeaderPermission:await contains({permissions:['declarativeNetRequestWithHostAccess']}),
    acpRelay:true,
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
  });
}
attachCookieListener();
chrome.permissions?.onAdded?.addListener(()=>attachCookieListener());
chrome.runtime.onConnectExternal.addListener(acpRelay.onConnectExternal);
chrome.runtime.onMessageExternal.addListener((message,sender,sendResponse)=>{
  if(message?.protocol===1&&message.op==='permissionsStatus'){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    capabilityFlags().then(data=>sendResponse({ok:true,data})).catch(()=>sendResponse({ok:false,error:'Could not inspect permissions',errorCode:'PERMISSIONS_ERROR'}));
    return true;
  }
  if(message?.protocol===1&&message.op==='requestPermissions'){
    try{checkSender(sender);}catch{sendResponse({ok:false,error:'Untrusted caller',errorCode:'UNTRUSTED_CALLER'});return false;}
    const scope=PERMISSION_SCOPES[message.args?.scope];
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
  bridge.dispatch(message,sender).then(async data=>{
    if(message?.op==='ping'){
      data={...data,...(await capabilityFlags())};
    }
    sendResponse({ok:true,data});
  }).catch(error=>sendResponse({ok:false,error:error.message,errorCode:error.code||(/Untrusted/i.test(error.message)?'UNTRUSTED_CALLER':'BRIDGE_ERROR')}));
  return true;
});
// No content scripts, offscreen documents, tabs, cookie exports, or backend calls.
