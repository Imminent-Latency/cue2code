import {BrowserSession,AocBrowserSession} from './browser-session.mjs';
import {LeetCodeClient} from './client.mjs';
import {AocClient} from './aoc-client.mjs';
import {Bridge,checkSender} from './bridge.mjs';
import {JudgeHeaders} from './judge-headers.mjs';
import {createAcpRelay} from './acp-relay.mjs';

const judgeHeaders=new JudgeHeaders({netRequest:chrome.declarativeNetRequest,extensionId:chrome.runtime.id});
const session=new BrowserSession({cookies:chrome.cookies,judgeHeaders});
const aocSession=new AocBrowserSession({cookies:chrome.cookies,judgeHeaders});
const bridge=new Bridge({client:new LeetCodeClient(session),aocClient:new AocClient(aocSession),storage:chrome.storage.local,windows:chrome.windows,tabs:chrome.tabs});
const acpRelay=createAcpRelay({
  checkSender,
  connectNative:name=>chrome.runtime.connectNative(name),
  getLastError:()=>chrome.runtime.lastError?.message||null
});

async function capabilityFlags(){
  return {
    version:chrome.runtime.getManifest().version,
    hasCsrfCookie:await session.hasCsrfCookie(),
    hasAocSessionCookie:await aocSession.hasSessionCookie(),
    leetcodePermission:await chrome.permissions.contains({origins:['https://leetcode.com/*']}),
    aocPermission:await chrome.permissions.contains({origins:['https://adventofcode.com/*']}),
    judgeHeaderPermission:await chrome.permissions.contains({permissions:['declarativeNetRequestWithHostAccess']}),
    acpRelay:true,
    nativeMessagingPermission:await chrome.permissions.contains({permissions:['nativeMessaging']})
  };
}

chrome.cookies.onChanged.addListener(changeInfo=>{
  // Inspect cookie name and removal flag only; never read or store session values.
  if(!changeInfo.removed&&changeInfo.cookie?.name==='LEETCODE_SESSION'&&changeInfo.cookie?.domain?.endsWith('leetcode.com')){
    void bridge.onSessionCookieDetected().catch(()=>{});
  }
  if(!changeInfo.removed&&changeInfo.cookie?.name==='session'&&changeInfo.cookie?.domain?.endsWith('adventofcode.com')){
    void bridge.onAocSessionCookieDetected().catch(()=>{});
  }
});
chrome.runtime.onConnectExternal.addListener(acpRelay.onConnectExternal);
chrome.runtime.onMessageExternal.addListener((message,sender,sendResponse)=>{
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
