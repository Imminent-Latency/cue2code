// Only this module touches browser cookies. The login cookie is never read;
// Chromium attaches it to credentialed requests to LeetCode itself.
import {isRemoteJudgeId} from './client.mjs';
function bridgeError(code,message){const e=new Error(message);e.code=code;return e;}
export class BrowserSession {
  // Keep native fetch bound to its worker global; calling a detached Web API as
  // this.fetcher(...) can otherwise trigger an illegal-invocation brand check.
  constructor({cookies,fetcher=(...args)=>fetch(...args),judgeHeaders}){this.cookies=cookies;this.fetcher=fetcher;this.judgeHeaders=judgeHeaders;}
  async hasCsrfCookie(){
    try{return Boolean((await this.cookies.get({url:'https://leetcode.com/',name:'csrftoken'}))?.value);}
    catch{return false;}
  }
  async diagnostics(){
    const query='query { userStatus { isSignedIn } }';
    const probes=[
      {name:'GraphQL GET',url:'https://leetcode.com/graphql/?query='+encodeURIComponent(query),method:'GET',headers:{Accept:'application/json'}},
      {name:'GraphQL POST',url:'https://leetcode.com/graphql/',method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({query})}
    ];
    const results=[];
    for(const {name,url,...options} of probes){
      try{
        const r=await this.fetcher(url,{...options,credentials:'include',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
        const result={name,status:r.status,type:r.headers.get('content-type')};
        if(result.type?.includes('json')){const data=await r.json();result.signedIn=data.data?.userStatus?.isSignedIn;result.graphqlErrors=!!data.errors;}
        results.push(result);
      }catch(error){results.push({name,error:error.name,message:['Illegal invocation','Failed to fetch','Load failed','NetworkError when attempting to fetch resource.'].includes(error.message)?error.message:'Network request failed'});}
    }
    return results;
  }
  async judgeDiagnostics(){
    // Deliberately incomplete payloads check request validation, not execution.
    // No source, language, question ID, or executable test input is sent.
    const results=[];
    for(const operation of ['interpret_solution','submit']){
      try{
        await this.request(`/problems/two-sum/${operation}/`,{method:'POST',body:{},authenticated:true});
        results.push({operation,result:'Unexpected success for an empty diagnostic payload'});
      }catch(error){results.push({operation,error:error.message});}
    }
    return results;
  }
  async request(endpoint,{method='GET',body,authenticated=false}={}){
    const resultPath=/^\/submissions\/detail\/([^/]+)\/check\/$/.exec(endpoint);
    const allowed=endpoint==='/graphql/'||/^\/problems\/[a-z0-9-]+\/(interpret_solution|submit)\/$/.test(endpoint)||(resultPath&&isRemoteJudgeId(resultPath[1]));
    if(!allowed)throw new Error('Unsupported LeetCode operation');
    const headers={Accept:'application/json'};
    if(method==='POST'){
      headers['Content-Type']='application/json';
      const csrf=await this.cookies.get({url:'https://leetcode.com/',name:'csrftoken'});
      if(csrf?.value)headers['x-csrftoken']=csrf.value;
      else if(authenticated)throw bridgeError('CSRF_MISSING','Your LeetCode session needs refreshing. Sign in normally, then close that tab and reconnect.');
    }
    let response;
    try{
      const send=()=>this.fetcher('https://leetcode.com'+endpoint,{method,headers,body:body?JSON.stringify(body):undefined,credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
      response=await (this.judgeHeaders?this.judgeHeaders.run(endpoint,method,send):send());
    }catch(error){if(error?.code==='HEADER_RULES_STALLED')throw error;throw bridgeError('NETWORK_ERROR','LeetCode did not complete the request. Check your connection or session; no automatic retry was performed.');}
    if(!response.ok){
      const detail=await rejectionDetail(response);
      const code=response.status===429?'RATE_LIMITED':/browser-verification/i.test(detail)?'VERIFICATION_REQUIRED':/authentication|CSRF/i.test(detail)?'SIGNED_OUT':'HTTP_ERROR';
      throw bridgeError(code,`LeetCode returned HTTP ${response.status}. ${detail}`);
    }
    if(!response.headers.get('content-type')?.includes('application/json'))throw bridgeError('VERIFICATION_REQUIRED','LeetCode returned a verification page instead of data. Open LeetCode normally to refresh the session.');
    // Do not expose response headers, redirects, cookies, or non-JSON challenge pages.
    return response.json();
  }
}

// Classify errors inside the worker. Never export raw bodies, cookie values,
// server-provided messages, headers, or challenge tokens to the app/journal.
export async function rejectionDetail(response){
  let body='';
  try{
    const reader=response.body?.getReader(),decoder=new TextDecoder();
    if(reader){
      let bytes=0;
      try{
        while(bytes<8192){
          const {done,value}=await reader.read();if(done)break;
          const part=value.subarray(0,8192-bytes);bytes+=part.length;body+=decoder.decode(part,{stream:true});
        }
        body+=decoder.decode();
      }finally{await reader.cancel();}
    }
  }catch{return 'The rejection body could not be inspected.';}
  if(!body.trim())return 'The response body was empty.';
  if(/referer checking failed|no referer|missing referer/i.test(body))return 'The response reports a missing or rejected Referer.';
  if(/origin checking failed|invalid origin|origin mismatch/i.test(body))return 'The response reports a rejected Origin.';
  if(/csrf.{0,80}(incorrect|missing|failed|invalid|mismatch)|(?:invalid|missing).{0,30}csrf/i.test(body))return 'The response reports a CSRF validation failure.';
  if(/just a moment|cf-chl-|challenges\.cloudflare\.com|verify you are human/i.test(body))return 'The response is a browser-verification challenge.';
  if(/not (?:logged|signed) in|authentication (?:required|failed)|login required/i.test(body))return 'The response reports that authentication is required.';
  if(response.status===429)return 'The service rate limited the request.';
  const format=response.headers.get('content-type')?.includes('json')?'JSON':'non-JSON';
  return `The service returned an unclassified ${format} rejection; response body omitted.`;
}

export class AocBrowserSession {
  constructor({cookies,fetcher=(...args)=>fetch(...args),judgeHeaders}){
    this.cookies=cookies;
    this.fetcher=fetcher;
    this.judgeHeaders=judgeHeaders;
  }
  canInspectCookies(){
    return typeof this.cookies?.isAvailable==='function'?Boolean(this.cookies.isAvailable()):Boolean(this.cookies?.get);
  }
  async hasSessionCookie(){
    try{return Boolean((await this.cookies.get({url:'https://adventofcode.com/',name:'session'}))?.value);}
    catch{return false;}
  }
  async requestText(endpoint,{method='GET',formBody,authenticated=false}={}){
    const allowed=endpoint==='/2026'||/^\/2026\/day\/([1-9]|1\d|2[0-5])(?:\/(input|answer))?$/.test(endpoint);
    if(!allowed)throw new Error('Unsupported Advent of Code operation');
    if(method!=='GET'&&method!=='POST')throw new Error('Unsupported HTTP method');
    if(method==='POST'&&!/^\/2026\/day\/([1-9]|1\d|2[0-5])\/answer$/.test(endpoint))throw new Error('Unsupported Advent of Code POST operation');
    if(authenticated&&this.canInspectCookies()){
      const hasCookie=await this.hasSessionCookie();
      if(!hasCookie)throw bridgeError('SIGNED_OUT','Sign in to Advent of Code in this browser first.');
    }
    const headers={Accept:'text/html, text/plain'};
    if(method==='POST'){
      headers['Content-Type']='application/x-www-form-urlencoded';
    }
    let response;
    try{
      const send=()=>this.fetcher('https://adventofcode.com'+endpoint,{
        method,
        headers,
        body:method==='POST'?formBody:undefined,
        credentials:'include',
        cache:'no-store',
        redirect:'error',
        signal:AbortSignal.timeout(20000)
      });
      response=await (this.judgeHeaders?.runAoc?this.judgeHeaders.runAoc(endpoint,method,send):send());
    }catch(error){
      if(error?.code==='HEADER_RULES_STALLED')throw error;
      throw bridgeError('NETWORK_ERROR','Advent of Code did not complete the request. Check your connection or session.');
    }
    if(!response.ok){
      if(response.status===400)throw bridgeError('SIGNED_OUT','Sign in to Advent of Code in this browser first.');
      if(response.status===404)throw bridgeError('NOT_FOUND','This Advent of Code 2026 puzzle is not unlocked yet.');
      if(response.status===429)throw bridgeError('RATE_LIMITED','Advent of Code rate limited this request. Wait a moment and retry.');
      throw bridgeError('HTTP_ERROR',`Advent of Code returned HTTP ${response.status}.`);
    }
    return response.text();
  }
}

export class SystemsCheckBrowserSession {
  constructor({cookies,fetcher=(...args)=>fetch(...args),judgeHeaders}){
    this.cookies=cookies;
    this.fetcher=fetcher;
    this.judgeHeaders=judgeHeaders;
  }
  canInspectCookies(){
    return typeof this.cookies?.isAvailable==='function'?Boolean(this.cookies.isAvailable()):Boolean(this.cookies?.get);
  }
  async hasSessionCookie(){
    try{return Boolean((await this.cookies.get({url:'https://systemscheck.dev/',name:'session'}))?.value);}
    catch{return false;}
  }
  async requestText(endpoint,{method='GET',formBody,authenticated=false}={}){
    const allowed=/^\/(?:$|missions(?:\?page=[1-9]\d?)?$|missions\/[1-9]\d{0,3}(?:\/input|\/parts\/[1-9]\d?\/answer)?$)/.test(endpoint);
    if(!allowed)throw new Error('Unsupported Systems Check operation');
    if(method!=='GET'&&method!=='POST')throw new Error('Unsupported HTTP method');
    if(method==='POST'&&!/^\/missions\/[1-9]\d{0,3}\/parts\/[1-9]\d?\/answer$/.test(endpoint))throw new Error('Unsupported Systems Check POST operation');
    if(authenticated&&this.canInspectCookies()){
      const hasCookie=await this.hasSessionCookie();
      if(!hasCookie)throw bridgeError('SIGNED_OUT','Sign in to Systems Check in this browser first.');
    }
    const headers={Accept:'text/html, text/plain'};
    if(method==='POST'){
      headers['Content-Type']='application/x-www-form-urlencoded';
    }
    let response;
    try{
      const send=()=>this.fetcher('https://systemscheck.dev'+endpoint,{
        method,
        headers,
        body:method==='POST'?formBody:undefined,
        credentials:'include',
        cache:'no-store',
        redirect:'follow',
        signal:AbortSignal.timeout(20000)
      });
      response=await (this.judgeHeaders?.runSystemsCheck?this.judgeHeaders.runSystemsCheck(endpoint,method,send):send());
    }catch(error){
      if(error?.code==='HEADER_RULES_STALLED')throw error;
      throw bridgeError('NETWORK_ERROR','Systems Check did not complete the request. Check your connection or session.');
    }
    if(response.url){
      let finalUrl;
      try{finalUrl=new URL(response.url);}catch{}
      if(finalUrl){
        if(finalUrl.origin!=='https://systemscheck.dev'){
          throw bridgeError('NETWORK_ERROR','Systems Check redirected to an unexpected origin.');
        }
        if(authenticated&&finalUrl.pathname.startsWith('/login')){
          throw bridgeError('SIGNED_OUT','Sign in to Systems Check in this browser first.');
        }
      }
    }
    if(!response.ok){
      if(response.status===401||response.status===403)throw bridgeError('SIGNED_OUT','Sign in to Systems Check in this browser first.');
      if(response.status===404)throw bridgeError('NOT_FOUND','This Systems Check mission is not available yet.');
      if(response.status===429)throw bridgeError('RATE_LIMITED','Systems Check rate limited this request. Wait a moment and retry.');
      throw bridgeError('HTTP_ERROR',`Systems Check returned HTTP ${response.status}.`);
    }
    return response.text();
  }
}

const LOCAL_LLM_HOSTS=new Set(['127.0.0.1','localhost','[::1]','::1']);
const LOCAL_LLM_ALLOWED_HEADERS=new Set(['accept','content-type','authorization','x-title','http-referer']);
const MAX_LOCAL_LLM_RESPONSE_CHARS=4_000_000;

export function validateLocalLlmRequest({url,method='GET',headers={},body,timeoutMs=120_000}){
  if(typeof url!=='string'||!url.trim())throw bridgeError('INVALID_LOCAL_LLM_URL','Local AI endpoint URL is required.');
  let parsed;
  try{parsed=new URL(url);}catch{throw bridgeError('INVALID_LOCAL_LLM_URL','Invalid local AI endpoint URL.');}
  if(parsed.protocol!=='http:'&&parsed.protocol!=='https:')throw bridgeError('INVALID_LOCAL_LLM_URL','Local AI endpoint must use http:// or https://.');
  if(parsed.username||parsed.password)throw bridgeError('INVALID_LOCAL_LLM_URL','Local AI endpoint URL must not include credentials.');
  if(!LOCAL_LLM_HOSTS.has(parsed.hostname.toLowerCase()))throw bridgeError('INVALID_LOCAL_LLM_URL','Cue2Code Bridge only proxies loopback (127.0.0.1 or localhost) AI endpoints.');
  if(!/^\/(?:[a-zA-Z0-9._-]+\/)*(?:models|api\/tags|chat\/completions)$/.test(parsed.pathname)){
    throw bridgeError('INVALID_LOCAL_LLM_URL','Unsupported local AI endpoint path.');
  }
  const upperMethod=String(method||'GET').toUpperCase();
  if(upperMethod==='GET'){
    if(!parsed.pathname.endsWith('/models')&&!parsed.pathname.endsWith('/api/tags')){
      throw bridgeError('INVALID_LOCAL_LLM_URL','GET requests are only allowed on /models or /api/tags.');
    }
  }else if(upperMethod==='POST'){
    if(!parsed.pathname.endsWith('/chat/completions')){
      throw bridgeError('INVALID_LOCAL_LLM_URL','POST requests are only allowed on /chat/completions.');
    }
  }else{
    throw bridgeError('INVALID_LOCAL_LLM_URL','Unsupported HTTP method for local AI request.');
  }
  const cleanHeaders={};
  if(headers&&typeof headers==='object'){
    for(const [k,v] of Object.entries(headers)){
      if(typeof v!=='string')continue;
      const lower=k.toLowerCase();
      if(LOCAL_LLM_ALLOWED_HEADERS.has(lower))cleanHeaders[k]=v;
    }
  }
  const clampedTimeout=Number.isFinite(timeoutMs)?Math.min(300_000,Math.max(1_000,Math.round(timeoutMs))):120_000;
  return {
    origin:parsed.origin,
    url:parsed.toString(),
    method:upperMethod,
    headers:cleanHeaders,
    body:upperMethod==='POST'&&typeof body==='string'?body:undefined,
    timeoutMs:clampedTimeout,
  };
}

export class LocalOllamaSession {
  constructor({fetcher=(...args)=>fetch(...args),judgeHeaders}={}){
    this.fetcher=fetcher;
    this.judgeHeaders=judgeHeaders;
  }
  async request(input){
    const req=validateLocalLlmRequest(input??{});
    const send=()=>this.fetcher(req.url,{
      method:req.method,
      headers:req.headers,
      body:req.body,
      credentials:'omit',
      cache:'no-store',
      redirect:'error',
      signal:AbortSignal.timeout(req.timeoutMs),
    });
    let response;
    try{
      response=await (this.judgeHeaders?.runLocalLlm?this.judgeHeaders.runLocalLlm(send):send());
    }catch(err){
      if(err?.code==='HEADER_RULES_STALLED')throw err;
      if(err?.name==='TimeoutError'||err?.name==='AbortError'){
        throw bridgeError('LOCAL_LLM_TIMEOUT',`Local AI request to ${req.origin} timed out.`);
      }
      throw bridgeError('LOCAL_LLM_UNREACHABLE',`Could not reach ${req.origin} from Cue2Code Bridge. Make sure Ollama (or your local server) is running.`);
    }
    const text=await response.text();
    if(text.length>MAX_LOCAL_LLM_RESPONSE_CHARS){
      throw bridgeError('LOCAL_LLM_RESPONSE_TOO_LARGE','Local AI response exceeded the maximum allowed size.');
    }
    const retryAfter=response.headers?.get?.('retry-after')??null;
    return {
      status:response.status,
      ok:Boolean(response.ok),
      text,
      ...(retryAfter?{retryAfter}:{}),
    };
  }
}
