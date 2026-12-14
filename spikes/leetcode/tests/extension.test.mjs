import test from 'node:test';
import assert from 'node:assert/strict';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {unzipSync} from 'fflate';
import {Bridge,checkSender,hash} from '../extension/bridge.mjs';
import {packageExtension} from '../tools/package-extension.mjs';
import {BrowserSession,AocBrowserSession,rejectionDetail} from '../extension/browser-session.mjs';
import {JudgeHeaders,judgeHeaderRule,aocHeaderRule} from '../extension/judge-headers.mjs';
import {ACP_HOST_NAME,ACP_PORT_NAME,MAX_PAGE_ENVELOPE_BYTES,createAcpRelay} from '../extension/acp-relay.mjs';
import {LeetCodeClient,isRemoteJudgeId} from '../client.mjs';
import {AocClient,parseAocCalendar,parseAocDay,parseAocSubmitResponse} from '../aoc-client.mjs';
const sender={url:'http://127.0.0.1:4318/',frameId:0,tab:{id:1,incognito:false}};
const args={kind:'submit',slug:'two-sum',code:'class Solution {}',idempotencyKey:'test-0000000000000001'};
function setup(overrides={}){
  let records={},writes=0;
  const storage={get:async key=>structuredClone(key?{[key]:records[key]}:records),set:async value=>{Object.assign(records,structuredClone(value));}};
  const client={status:async()=>({isSignedIn:true,username:'fixture',isPremium:true}),problem:async()=>({questionId:'1',title:'Two Sum',javaStarter:'class Solution {}',exampleInputs:{raw:'[2,7]\n9'},locked:false}),execute:async()=>{writes++;return {submission_id:123,interpret_id:'run-123'};},result:async()=>({state:'SUCCESS',status_code:10,status_msg:'Accepted',total_correct:66,total_testcases:66,credentials:'must-not-leak'}),submission:async()=>({code:args.code,question:{questionId:'1'},lang:{name:'Java'},statusCode:10}),...overrides};
  const bridge=new Bridge({client,storage});
  return {bridge,client,storage,dispatch:(op,input=args,from=sender)=>bridge.dispatch({protocol:1,op,args:input},from),writes:()=>writes,records:()=>records};
}
test('rejects other sites, ports, embedded frames, and incognito callers before I/O',async()=>{
  const s=setup({status:()=>assert.fail('must not call account')});
  for(const from of [{...sender,url:'https://evil.test/'},{...sender,url:'http://127.0.0.1:9999/'},{...sender,frameId:2},{...sender,tab:{id:1,incognito:true}}])await assert.rejects(s.dispatch('status',{},from),/Untrusted/);
});
test('does not expose generic URL, GraphQL, cookie or header operations',async()=>{
  const s=setup();for(const op of ['fetch','graphql','cookies','headers'])await assert.rejects(s.dispatch(op),/Unsupported/);
});
test('concurrent repeated submission is sent once; different snapshot with same key fails',async()=>{
  const s=setup(),[a,b]=await Promise.all([s.dispatch('start'),s.dispatch('start')]);assert.equal(a.remoteId,b.remoteId);assert.equal(s.writes(),1);
  await assert.rejects(s.dispatch('start',{...args,code:'different'}),/another account or snapshot/);
});
test('restart reuses saved judge ID without resubmitting',async()=>{
  const s=setup();await s.dispatch('start');const resumed=new Bridge(s);
  const job=await resumed.dispatch({protocol:1,op:'start',args},sender);assert.equal(job.remoteId,'123');assert.equal(s.writes(),1);
});
test('unknown POST outcome stays unknown after repeat, never automatically resubmits',async()=>{
  let calls=0;const s=setup({execute:async()=>{calls++;throw new Error('Connection dropped');}});
  assert.equal((await s.dispatch('start')).state,'unknown');assert.equal((await s.dispatch('start')).state,'unknown');assert.equal(calls,1);
});
test('interrupted journal with no remote ID is never replayed',async()=>{
  const s=setup();await s.storage.set({['job:'+args.idempotencyKey]:{...args,id:args.idempotencyKey,account:'fixture',state:'sending',fingerprint:await hash(JSON.stringify({kind:args.kind,slug:args.slug,code:args.code}))}});
  assert.equal((await s.dispatch('start')).state,'unknown');assert.equal(s.writes(),0);
});
test('signed-out, locked, and invalid requests cannot reach the judge',async()=>{
  for(const overrides of [{status:async()=>({isSignedIn:false})},{problem:async()=>({locked:true})}]){const s=setup(overrides);await assert.rejects(s.dispatch('start'));assert.equal(s.writes(),0);}
  const s=setup();await assert.rejects(s.dispatch('start',{...args,slug:'../../account'}));await assert.rejects(s.dispatch('start',{...args,code:'x'.repeat(100001)}));assert.equal(s.writes(),0);
});
test('normalizes wrong answers and returns only allowed judge fields',async()=>{
  const s=setup({result:async()=>({state:'SUCCESS',status_code:10,status_msg:'Accepted',correct_answer:false,compare_result:'01',std_output_list:['i=0 j=4\n','',''],cookies:'must-not-leak'})});
  const job=await s.dispatch('start',{...args,kind:'run'});const result=await s.dispatch('job',{id:job.id});assert.equal(result.summary.verdict,'Wrong Answer');assert.equal(result.result.compare_result,'01');assert.deepEqual(result.result.std_output_list,['i=0 j=4\n','','']);assert.equal(result.result.cookies,undefined);
});
test('verifies stored source against frozen snapshot, detects a mismatch',async()=>{
  const s=setup();await s.dispatch('start');await s.dispatch('job',{id:args.idempotencyKey});assert.equal((await s.dispatch('verify',{id:args.idempotencyKey})).sourceVerification.matches,true);
  s.client.submission=async()=>({code:'different',question:{questionId:'1'}});assert.equal((await s.dispatch('verify',{id:args.idempotencyKey})).sourceVerification.matches,false);
  assert.equal(JSON.stringify(s.records()).includes(args.code),false);
});
test('uses automatic credentials; reads only CSRF locally, never returns headers',async()=>{
  const reads=[],requests=[];const session=new BrowserSession({cookies:{get:async details=>{reads.push(details);return {value:'local-csrf-secret'};}},fetcher:async(url,options)=>{requests.push({url,options});return Response.json({data:{ok:true}},{headers:{'set-cookie':'secret-cookie'}});}});
  const result=await session.request('/problems/two-sum/submit/',{method:'POST',authenticated:true,body:{lang:'java'}});
  assert.deepEqual(reads,[{url:'https://leetcode.com/',name:'csrftoken'}]);assert.equal(requests[0].options.credentials,'include');assert.equal(requests[0].options.headers.Cookie,undefined);assert.equal(requests[0].options.headers['x-csrftoken'],'local-csrf-secret');assert.equal(JSON.stringify(result).includes('secret'),false);
  await assert.rejects(session.request('https://evil.test'));await assert.rejects(session.request('/accounts/'));
});
test('does not leak challenge bodies or auto-retry rejected requests',async()=>{
  let calls=0;const session=new BrowserSession({cookies:{get:async()=>null},fetcher:async()=>{calls++;return new Response('private challenge data',{status:403});}});
  await assert.rejects(session.request('/graphql/'),error=>error.message.includes('403')&&!error.message.includes('private'));assert.equal(calls,1);
});
test('calls native fetch with its global receiver rather than the session object',async()=>{
  const original=globalThis.fetch;
  try{
    globalThis.fetch=function(){assert.ok(this===undefined||this===globalThis,'fetch receiver must be its global context');return Promise.resolve(Response.json({data:{ok:true}}));};
    const session=new BrowserSession({cookies:{get:async()=>null}});
    assert.deepEqual(await session.request('/graphql/'),{data:{ok:true}});
  }finally{globalThis.fetch=original;}
});
test('classifies rejection reasons without returning raw bodies or server secrets',async()=>{
  for(const [body,expected] of [
    ['CSRF Failed: Referer checking failed - no Referer. token=secret','Referer'],
    ['Origin checking failed: chrome-extension://private-id','Origin'],
    ['CSRF token missing or incorrect: private-token','CSRF'],
    ['<title>Just a moment...</title> secret-challenge','browser-verification'],
    ['Authentication required private-cookie','authentication'],
    ['private unknown payload','unclassified'],
    ['', 'empty']
  ]){
    const detail=await rejectionDetail(new Response(body,{status:499}));
    assert.ok(detail.includes(expected),detail);assert.doesNotMatch(detail,/secret|private|chrome-extension/);
  }
});
test('judge diagnostics send no executable payload and never repeat a rejected POST',async()=>{
  const requests=[];
  const session=new BrowserSession({cookies:{get:async()=>({value:'private-csrf'})},fetcher:async(url,options)=>{
    requests.push({url,options});return new Response('CSRF verification failed private-secret',{status:499});
  }});
  const result=await session.judgeDiagnostics();assert.equal(requests.length,2);
  for(const {url,options} of requests){assert.match(url,/two-sum\/(interpret_solution|submit)\/$/);assert.deepEqual(JSON.parse(options.body),{});}
  assert.ok(result.every(r=>r.error.includes('CSRF')));assert.doesNotMatch(JSON.stringify(result),/private/);
});
test('package has minimal core permissions, lazy optional permissions, and only LeetCode + AoC optional access',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../extension/manifest.json',import.meta.url),'utf8'));
  assert.deepEqual(manifest.permissions,['storage']);assert.deepEqual(manifest.optional_permissions,['cookies','declarativeNetRequestWithHostAccess','nativeMessaging']);assert.equal(manifest.host_permissions,undefined);assert.deepEqual(manifest.optional_host_permissions,['https://leetcode.com/*','https://adventofcode.com/*']);assert.equal(manifest.content_scripts,undefined);
});
test('preparing the unpacked bridge preserves its identity, guided setup and optional permissions', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'cue2code-extension-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['extension', 'tools', 'client.mjs', 'aoc-client.mjs']) {
    await cp(new URL('../' + file, import.meta.url), path.join(root, file), { recursive: true });
  }
  await mkdir(path.join(root, 'public'));
  const manifestPath = path.join(root, 'extension/manifest.json');
  const original = await readFile(manifestPath, 'utf8');
  const prepare = (...args) => execFileSync(process.execPath, [path.join(root, 'tools/prepare-extension.mjs'), ...args]);
  prepare('--origin', 'http://127.0.0.1:4319');
  assert.match(await readFile(path.join(root, 'extension/origins.mjs'), 'utf8'), /127\.0\.0\.1:4319/);
  prepare();
  assert.equal(await readFile(manifestPath, 'utf8'), original);
  assert.equal(JSON.parse(original).options_page, 'setup.html');
});
const fixtureExtensionId='a'.repeat(32);
test('judge header rules cannot affect other sites, tabs, operations or methods',()=>{
  const rule=judgeHeaderRule('/problems/two-sum/submit/',fixtureExtensionId);
  assert.deepEqual(rule.condition,{urlFilter:'|https://leetcode.com/problems/two-sum/submit/|',initiatorDomains:[fixtureExtensionId],requestMethods:['post'],resourceTypes:['xmlhttprequest']});
  assert.deepEqual(rule.action.requestHeaders,[{header:'Origin',operation:'set',value:'https://leetcode.com'},{header:'Referer',operation:'set',value:'https://leetcode.com/problems/two-sum/'}]);
  for(const endpoint of ['/graphql/','/accounts/','/problems/../submit/','https://evil.test/','/problems/two-sum/submit/?other=1'])assert.throws(()=>judgeHeaderRule(endpoint,fixtureExtensionId));
  assert.throws(()=>judgeHeaderRule('/problems/two-sum/submit/','evil.test'));
});
test('judge header scopes serialize concurrent calls and clean up after rejection',async()=>{
  const events=[];
  const headers=new JudgeHeaders({extensionId:fixtureExtensionId,netRequest:{updateSessionRules:async update=>{events.push(update.addRules?'install':'remove');}}});
  await Promise.allSettled([
    headers.run('/problems/two-sum/submit/','POST',async()=>{events.push('submit');throw new Error('rejected');}),
    headers.run('/problems/two-sum/interpret_solution/','POST',async()=>events.push('run'))
  ]);
  assert.deepEqual(events,['install','submit','remove','install','run','remove']);
  await headers.run('/graphql/','POST',async()=>events.push('graphql'));
  await headers.run('/problems/two-sum/submit/','GET',async()=>events.push('get'));
  assert.deepEqual(events.slice(6),['graphql','get']);
});
test('header cleanup failure preserves the already received submission ID',async()=>{
  const headers=new JudgeHeaders({extensionId:fixtureExtensionId,netRequest:{updateSessionRules:async update=>{if(!update.addRules)throw new Error('worker cleanup interrupted');}}});
  assert.deepEqual(await headers.run('/problems/two-sum/submit/','POST',async()=>({submission_id:123})),{submission_id:123});
  assert.equal(headers.cleanupFailed,true);
});
test('fractional Run IDs survive journaling and poll through the real client and URL allowlist',async()=>{
  const id='runcode_1627219627.5662382_EI7iasnhLm';
  const s=setup({execute:async()=>({interpret_id:id})});
  const job=await s.dispatch('start',{...args,kind:'run'});assert.equal(job.remoteId,id);assert.equal(job.state,'judging');
  const requested=[];
  const session=new BrowserSession({cookies:{get:async()=>null},fetcher:async url=>{requested.push(url);return Response.json({state:'SUCCESS',correct_answer:true});}});
  const client=new LeetCodeClient(session);
  assert.equal((await client.result(job.remoteId)).correct_answer,true);
  assert.deepEqual(requested,[`https://leetcode.com/submissions/detail/${id}/check/`]);
  for(const bad of ['..','a/../../accounts','x?next=account','x#fragment','a..b','%2e%2e','x'.repeat(201)]){
    assert.equal(isRemoteJudgeId(bad),false);
    await assert.rejects(client.result(bad));
    await assert.rejects(session.request(`/submissions/detail/${bad}/check/`));
  }
  assert.equal(requested.length,1);
});
test('HTTP-success error payloads remain non-retriable and do not leak their contents',async()=>{
  const s=setup({execute:async()=>({error:'Run code too soon. private-server-data'})});
  const job=await s.dispatch('start',{...args,kind:'run'});
  assert.equal(job.state,'unknown');assert.match(job.error,/wait/);assert.doesNotMatch(job.error,/private/);
});
test('status reports explicit ready or signed-out state with loginUrl and structured error codes',async()=>{
  const ready=setup();
  assert.deepEqual(await ready.dispatch('status',{}),{isSignedIn:true,username:'fixture',isPremium:true,state:'ready',loginUrl:'https://leetcode.com/accounts/login/'});
  const signedOut=setup({status:async()=>({isSignedIn:false})});
  assert.deepEqual(await signedOut.dispatch('status',{}),{isSignedIn:false,state:'signed-out',loginUrl:'https://leetcode.com/accounts/login/'});
  await assert.rejects(signedOut.dispatch('recent',{}),err=>err.code==='SIGNED_OUT');

  const withCookie=new BrowserSession({cookies:{get:async()=>({value:'secret-csrf-value'})},fetcher:async()=>Response.json({ok:true})});
  assert.equal(await withCookie.hasCsrfCookie(),true);
  const withoutCookie=new BrowserSession({cookies:{get:async()=>null},fetcher:async()=>Response.json({ok:true})});
  assert.equal(await withoutCookie.hasCsrfCookie(),false);
  await assert.rejects(withoutCookie.request('/problems/two-sum/submit/',{method:'POST',authenticated:true,body:{}}),err=>err.code==='CSRF_MISSING');

  const rateLimited=new BrowserSession({cookies:{get:async()=>null},fetcher:async()=>new Response('slow down',{status:429})});
  await assert.rejects(rateLimited.request('/graphql/'),err=>err.code==='RATE_LIMITED');
  const challenge=new BrowserSession({cookies:{get:async()=>null},fetcher:async()=>new Response('<title>Just a moment...</title>',{status:403})});
  await assert.rejects(challenge.request('/graphql/'),err=>err.code==='VERIFICATION_REQUIRED');
});
test('extension-managed auth popup opens only fixed LeetCode URLs and auto-closes only its own window on login',async()=>{
  let records={},signedIn=false,nextWinId=70;
  const created=[],removed=[],focusedWindows=[],activatedTabs=[];
  const storage={get:async key=>structuredClone(key?{[key]:records[key]}:records),set:async value=>{Object.assign(records,structuredClone(value));}};
  const client={status:async()=>signedIn?{isSignedIn:true,username:'ldev',isPremium:false}:{isSignedIn:false}};
  const windows={
    create:async opts=>{const id=++nextWinId;created.push({id,...opts});return {id};},
    update:async(id,opts)=>{focusedWindows.push({id,...opts});return {id};},
    remove:async id=>{removed.push(id);}
  };
  const tabs={update:async(id,opts)=>{activatedTabs.push({id,...opts});return {id};}};
  const bridge=new Bridge({client,storage,windows,tabs});
  const caller={url:'http://127.0.0.1:4318/',frameId:0,tab:{id:9,windowId:3,incognito:false}};

  await assert.rejects(bridge.dispatch({protocol:1,op:'openAuthWindow',args:{mode:'https://evil.test'}},caller),/Invalid auth window mode/);
  await assert.rejects(bridge.dispatch({protocol:1,op:'openAuthWindow',args:{mode:'login'}},{...caller,url:'https://evil.test/'}),/Untrusted/);

  const first=await bridge.dispatch({protocol:1,op:'openAuthWindow',args:{mode:'login',width:520,height:700,left:200,top:100}},caller);
  assert.deepEqual(first,{opened:true,reused:false});
  assert.equal(created.length,1);
  assert.equal(created[0].url,'https://leetcode.com/accounts/login/');
  assert.equal(created[0].type,'popup');

  const second=await bridge.dispatch({protocol:1,op:'openAuthWindow',args:{mode:'login'}},caller);
  assert.deepEqual(second,{opened:true,reused:true});
  assert.equal(created.length,1);

  // While still signed out, cookie check does not close the popup.
  assert.deepEqual(await bridge.onSessionCookieDetected(),{closed:false});
  assert.deepEqual(removed,[]);

  // Once signed in, onSessionCookieDetected closes only that popup window and focuses the caller tab/window.
  signedIn=true;
  assert.deepEqual(await bridge.onSessionCookieDetected(),{closed:true});
  assert.deepEqual(removed,[71]);
  assert.deepEqual(focusedWindows.at(-1),{id:3,focused:true});
  assert.deepEqual(activatedTabs,[{id:9,active:true}]);

  // Subsequent cookie changes with no tracked auth popup never touch any window.
  assert.deepEqual(await bridge.onSessionCookieDetected(),{closed:false});
  assert.deepEqual(removed,[71]);
});

test('supports 6-language starter extraction, execution lang forwarding, and rejects missing starter or invalid lang',async()=>{
  const requests=[];
  const session={
    request:async(url,options)=>{
      requests.push({url,options});
      if(url==='/graphql/')return {data:{question:{questionId:'1',questionFrontendId:'1',title:'Two Sum',titleSlug:'two-sum',difficulty:'Easy',isPaidOnly:false,content:'<p>Two Sum</p>',sampleTestCase:'[2,7]\n9',exampleTestcases:'[2,7]\n9',codeSnippets:[{lang:'Java',langSlug:'java',code:'class Solution {}'},{lang:'C++',langSlug:'cpp',code:'class Solution { public: int f(); };'},{lang:'Python3',langSlug:'python3',code:'class Solution:\n    pass'},{lang:'JavaScript',langSlug:'javascript',code:'var f = function() {};'},{lang:'TypeScript',langSlug:'typescript',code:'function f(): void {}'},{lang:'Rust',langSlug:'rust',code:'impl Solution {}'}],metaData:'{"params":[{"name":"nums","type":"integer[]"}]}',topicTags:[]}}};
      return {submission_id:456};
    }
  };
  const client=new LeetCodeClient(session);
  const prob=await client.problem('two-sum');
  assert.equal(prob.javaStarter,'class Solution {}');
  assert.equal(prob.cppStarter,'class Solution { public: int f(); };');
  assert.equal(prob.starters.python,'class Solution:\n    pass');
  assert.equal(prob.starters.typescript,'function f(): void {}');
  assert.equal(prob.starters.rust,'impl Solution {}');
  await client.execute('submit',prob,'class Solution { public: int f() { return 0; } };',undefined,'cpp');
  assert.equal(requests.at(-1).options.body.lang,'cpp');
  await client.execute('submit',prob,'class Solution:\n pass',undefined,'python3');
  assert.equal(requests.at(-1).options.body.lang,'python3');
  await client.execute('submit',prob,'class Solution {}');
  assert.equal(requests.at(-1).options.body.lang,'java');
  await assert.rejects(client.execute('submit',prob,'+++',undefined,'brainfuck'),/Unsupported language/);

  const executed=[];
  const s=setup({
    problem:async()=>({questionId:'1',title:'Two Sum',javaStarter:'class Solution {}',cppStarter:'class Solution { public: int f(); };',starters:{java:'class Solution {}',cpp:'class Solution { public: int f(); };',python:'class Solution:\n    pass'},exampleInputs:{raw:'[2,7]\n9'},locked:false}),
    execute:async(kind,problem,code,input,lang)=>{executed.push({kind,code,lang});return {submission_id:789,interpret_id:'run-789'};}
  });
  const cppJob=await s.dispatch('start',{...args,lang:'cpp',idempotencyKey:'test-cpp-0000000000001'});
  assert.equal(cppJob.lang,'cpp');
  assert.equal(cppJob.state,'judging');
  await s.dispatch('job',{id:cppJob.id});
  const pyJob=await s.dispatch('start',{...args,lang:'python',idempotencyKey:'test-py-00000000000001'});
  assert.equal(pyJob.lang,'python3');
  await s.dispatch('job',{id:pyJob.id});
  assert.deepEqual(executed,[{kind:'submit',code:args.code,lang:'cpp'},{kind:'submit',code:args.code,lang:'python3'}]);
  await assert.rejects(s.dispatch('start',{...args,lang:'brainfuck',idempotencyKey:'test-bad-0000000000001'}),/Unsupported language/);

  const noCpp=setup({problem:async()=>({questionId:'1',title:'Two Sum',javaStarter:'class Solution {}',cppStarter:null,exampleInputs:{raw:'[2,7]\n9'},locked:false})});
  await assert.rejects(noCpp.dispatch('start',{...args,lang:'cpp',idempotencyKey:'test-nocpp-00000000001'}),/cpp starter/);
});

test('list bridge forwards limit<=100, tag, orderBy and client preserves acRate',async()=>{
  const queries=[];
  const session={
    request:async(url,options)=>{
      queries.push({url,options});
      return {data:{problemsetQuestionList:{totalNum:1,questions:[{questionFrontendId:'1',title:'Two Sum',titleSlug:'two-sum',difficulty:'Easy',acRate:55.1,isPaidOnly:false,status:null,topicTags:[{name:'Array',slug:'array'}]}]}}};
    }
  };
  const client=new LeetCodeClient(session);
  const page=await client.list({skip:0,limit:100,tag:'hash-table',orderBy:'AC_RATE_DESC'});
  assert.equal(page.questions[0].acRate,55.1);
  assert.deepEqual(queries[0].options.body.variables.filters,{tags:['hash-table'],orderBy:'AC_RATE',sortOrder:'DESCENDING'});

  const listCalls=[];
  const s=setup({list:async(opts)=>{listCalls.push(opts);return {totalNum:1,questions:[]};}});
  await s.dispatch('list',{skip:200,limit:100,search:'',difficulty:'MEDIUM',tag:'binary-search',orderBy:'AC_RATE_ASC'});
  assert.deepEqual(listCalls[0],{skip:200,limit:100,search:'',difficulty:'MEDIUM',tag:'binary-search',orderBy:'AC_RATE_ASC'});
  await assert.rejects(s.dispatch('list',{limit:101}),/Invalid search filters/);
  await assert.rejects(s.dispatch('list',{tag:'../bad'}),/Invalid search filters/);
  await assert.rejects(s.dispatch('list',{orderBy:'DROP_TABLE'}),/Invalid search filters/);
});

test('aocHeaderRule and JudgeHeaders.runAoc scope strictly to 2026 answer POSTs',async()=>{
  const rule=aocHeaderRule('/2026/day/1/answer',fixtureExtensionId);
  assert.deepEqual(rule.condition,{urlFilter:'|https://adventofcode.com/2026/day/1/answer|',initiatorDomains:[fixtureExtensionId],requestMethods:['post'],resourceTypes:['xmlhttprequest']});
  assert.deepEqual(rule.action.requestHeaders,[{header:'Origin',operation:'set',value:'https://adventofcode.com'},{header:'Referer',operation:'set',value:'https://adventofcode.com/2026/day/1'}]);
  for(const bad of ['/2025/day/1/answer','/2026/day/26/answer','/2026/day/1/input','https://evil.test/']){
    assert.throws(()=>aocHeaderRule(bad,fixtureExtensionId));
  }
  const events=[];
  const headers=new JudgeHeaders({extensionId:fixtureExtensionId,netRequest:{updateSessionRules:async u=>{events.push(u.addRules?'install':'remove');}}});
  await headers.runAoc('/2026/day/4/answer','POST',async()=>events.push('submit'));
  await headers.runAoc('/2026/day/4/answer','GET',async()=>events.push('get'));
  assert.deepEqual(events,['install','submit','remove','get']);
});

test('AocBrowserSession restricts endpoints, never exposes session cookie, and classifies errors',async()=>{
  const requests=[];
  const session=new AocBrowserSession({
    cookies:{get:async()=>({value:'secret-aoc-session-cookie'})},
    fetcher:async(url,options)=>{
      requests.push({url,options});
      return new Response('12345\n');
    }
  });
  const text=await session.requestText('/2026/day/1/input',{authenticated:true});
  assert.equal(text,'12345\n');
  assert.equal(requests[0].url,'https://adventofcode.com/2026/day/1/input');
  assert.equal(requests[0].options.credentials,'include');
  assert.equal(requests[0].options.headers.Cookie,undefined);
  await assert.rejects(session.requestText('/2025/day/1/input'));
  await assert.rejects(session.requestText('/2026/day/1/input',{method:'POST'}));

  const signedOut=new AocBrowserSession({cookies:{get:async()=>null},fetcher:async()=>new Response('no')});
  await assert.rejects(signedOut.requestText('/2026/day/1/input',{authenticated:true}),err=>err.code==='SIGNED_OUT');
  const rateLimited=new AocBrowserSession({cookies:{get:async()=>({value:'ok'})},fetcher:async()=>new Response('slow',{status:429})});
  await assert.rejects(rateLimited.requestText('/2026'),err=>err.code==='RATE_LIMITED');
});

test('Bridge AoC operations validate inputs, require sign-in for input/submit, and auto-close aoc-login popup',async()=>{
  let records={},signedIn=false,nextWinId=10;
  const created=[],removed=[],submits=[];
  const storage={get:async key=>structuredClone(key?{[key]:records[key]}:records),set:async v=>{Object.assign(records,structuredClone(v));}};
  const aocClient={
    status:async()=>signedIn?{isSignedIn:true,username:'elf42',stars:3,state:'ready',loginUrl:'https://adventofcode.com/2026/auth/login'}:{isSignedIn:false,state:'signed-out',loginUrl:'https://adventofcode.com/2026/auth/login'},
    calendar:async y=>parseAocCalendar('<div class="user">elf42 <span class="star-count">3*</span></div><a href="/2026/day/1" class="calendar-verycomplete">*</a>',y),
    day:async(y,d)=>parseAocDay('<article class="day-desc"><h2>--- Day 1: Test ---</h2><pre><code>123</code></pre></article>',d,y),
    input:async()=>'line1\nline2\n',
    submit:async(y,d,l,a)=>{submits.push({y,d,l,a});return parseAocSubmitResponse("<article><p>That's the right answer! [<a href='/2026/day/1'>Return to Day 1</a>]</p></article>",{year:y,day:d,level:l,answer:a});}
  };
  const bridge=new Bridge({
    client:{status:async()=>({isSignedIn:false})},
    aocClient,
    storage,
    windows:{create:async opts=>{const id=++nextWinId;created.push({id,...opts});return {id};},update:async()=>{},remove:async id=>{removed.push(id);}},
    tabs:{update:async()=>{}}
  });
  await assert.rejects(bridge.dispatch({protocol:1,op:'aocInput',args:{day:1}},sender),err=>err.code==='SIGNED_OUT');
  await assert.rejects(bridge.dispatch({protocol:1,op:'aocSubmit',args:{day:1,level:1,answer:'42'}},sender),err=>err.code==='SIGNED_OUT');
  await bridge.dispatch({protocol:1,op:'openAuthWindow',args:{mode:'aoc-login'}},sender);
  assert.equal(created[0].url,'https://adventofcode.com/2026/auth/login');
  assert.deepEqual(await bridge.onAocSessionCookieDetected(),{closed:false});

  signedIn=true;
  assert.deepEqual(await bridge.onAocSessionCookieDetected(),{closed:true});
  assert.deepEqual(removed,[11]);
  const cal=await bridge.dispatch({protocol:1,op:'aocCalendar',args:{year:2026}},sender);
  assert.equal(cal.isSignedIn,true);
  assert.equal(cal.totalStars,3);
  const inp=await bridge.dispatch({protocol:1,op:'aocInput',args:{year:2026,day:1}},sender);
  assert.equal(inp.input,'line1\nline2\n');
  const sub=await bridge.dispatch({protocol:1,op:'aocSubmit',args:{year:2026,day:1,level:1,answer:' 99 '}},sender);
  assert.equal(sub.verdict,'correct');
  assert.deepEqual(submits,[{y:2026,d:1,l:1,a:'99'}]);
  await assert.rejects(bridge.dispatch({protocol:1,op:'aocSubmit',args:{year:2026,day:1,level:3,answer:'99'}},sender));
  await assert.rejects(bridge.dispatch({protocol:1,op:'aocDay',args:{year:2025,day:1}},sender));
});

function createFakePort({name=ACP_PORT_NAME,sender:portSender=sender}={}){
  const msgListeners=[],discListeners=[];
  return {
    name,
    sender:portSender,
    posted:[],
    disconnected:false,
    onMessage:{addListener:fn=>msgListeners.push(fn)},
    onDisconnect:{addListener:fn=>discListeners.push(fn)},
    postMessage(msg){this.posted.push(msg);},
    disconnect(){if(!this.disconnected){this.disconnected=true;for(const fn of discListeners)fn();}},
    emitMessage(msg){for(const fn of msgListeners)fn(msg);}
  };
}

test('createAcpRelay enforces origin, port name, single connection, envelope safety, and relays native messages cleanly',()=>{
  const nativePorts=[];
  let nativeCalls=0;
  const relay=createAcpRelay({
    checkSender,
    connectNative:host=>{
      assert.equal(host,ACP_HOST_NAME);
      nativeCalls++;
      const np=createFakePort();
      nativePorts.push(np);
      return np;
    }
  });

  // Wrong port name and untrusted origins never spawn native host.
  const wrongName=createFakePort({name:'other-port'});
  relay.onConnectExternal(wrongName);
  assert.equal(wrongName.disconnected,true);
  assert.equal(nativeCalls,0);

  const badOrigin=createFakePort({sender:{...sender,url:'https://evil.example/'}});
  relay.onConnectExternal(badOrigin);
  assert.equal(badOrigin.disconnected,true);
  assert.equal(nativeCalls,0);

  const goodPage=createFakePort();
  relay.onConnectExternal(goodPage);
  assert.equal(nativeCalls,1);
  assert.equal(relay.isActive(),true);

  // Concurrent second tab rejected while first is active.
  const secondPage=createFakePort();
  relay.onConnectExternal(secondPage);
  assert.equal(secondPage.disconnected,true);
  assert.match(secondPage.posted[0].message,/already connected/i);
  assert.equal(nativeCalls,1);

  // Bidirectional relay works for allowed envelopes.
  nativePorts[0].emitMessage({type:'bridge_ready',providers:[{id:'agy-acp'}]});
  assert.deepEqual(goodPage.posted,[{type:'bridge_ready',providers:[{id:'agy-acp'}]}]);

  goodPage.emitMessage({type:'select_provider',provider:'agy-acp'});
  assert.deepEqual(nativePorts[0].posted,[{type:'select_provider',provider:'agy-acp'}]);

  // Disallowed envelope type or oversized payload terminates session.
  goodPage.emitMessage({type:'exec_shell',command:'id'});
  assert.equal(goodPage.disconnected,true);
  assert.equal(nativePorts[0].disconnected,true);
  assert.equal(relay.isActive(),false);

  // Fresh connection allowed after disconnect, rejects > 512 KB envelopes.
  const page2=createFakePort();
  relay.onConnectExternal(page2);
  assert.equal(nativeCalls,2);
  page2.emitMessage({type:'acp',message:{jsonrpc:'2.0',id:1,method:'session/prompt',params:{text:'x'.repeat(MAX_PAGE_ENVELOPE_BYTES+10)}}});
  assert.equal(page2.disconnected,true);
  assert.equal(nativePorts[1].disconnected,true);
  assert.equal(relay.isActive(),false);
});

test('background worker handles permissionsStatus, requestPermissions scopes, and lazy cookie listener attachment',async()=>{
  const prevChrome=Object.getOwnPropertyDescriptor(globalThis,'chrome');
  const grantedPerms=new Set();
  const cookieChangedListeners=[];
  const permAddedListeners=[];
  const extMsgListeners=[];
  const mockStorage={
    _m:{},
    async get(k){return typeof k==='string'?{[k]:this._m[k]}:{};},
    async set(obj){Object.assign(this._m,obj);},
    async remove(k){delete this._m[k];}
  };
  const keyFor=q=>JSON.stringify({p:[...(q.permissions||[])].sort(),o:[...(q.origins||[])].sort()});
  let exposeCookiesApi=false;
  let installed;
  let openedSetup=0;
  const mockChrome={
    runtime:{
      onInstalled:{addListener:fn=>installed=fn},
      openOptionsPage:async()=>{openedSetup++;},
      id:'test-ext-id',
      lastError:null,
      getURL:(pathname)=>'chrome-extension://lodbloofininlhaelhppdkahkfiglmbm'+pathname,
      getManifest:()=>({version:'0.5.0',permissions:['storage']}),
      onConnectExternal:{addListener:()=>{}},
      onMessageExternal:{addListener:fn=>extMsgListeners.push(fn)},
      connectNative:()=>createFakePort()
    },
    storage:{local:mockStorage},
    windows:{create:async()=>({id:1}),remove:async()=>{}},
    tabs:{query:async()=>[]},
    permissions:{
      onAdded:{addListener:fn=>permAddedListeners.push(fn)},
      async contains(q){
        if(q.origins?.includes('https://leetcode.com/*'))return grantedPerms.has('leetcode');
        if(q.origins?.includes('https://adventofcode.com/*'))return grantedPerms.has('aoc');
        if(q.permissions?.includes('nativeMessaging'))return grantedPerms.has('nativeMessaging');
        if(q.permissions?.includes('declarativeNetRequestWithHostAccess'))return grantedPerms.has('leetcode')||grantedPerms.has('aoc');
        return grantedPerms.has(keyFor(q));
      },
      async request(q){
        if(q.origins?.includes('https://leetcode.com/*')){grantedPerms.add('leetcode');exposeCookiesApi=true;return true;}
        if(q.origins?.includes('https://adventofcode.com/*')){grantedPerms.add('aoc');exposeCookiesApi=true;return true;}
        if(q.permissions?.includes('nativeMessaging')){grantedPerms.add('nativeMessaging');return true;}
        return false;
      }
    },
    get cookies(){
      return exposeCookiesApi
        ? {get:async()=>null,onChanged:{addListener:fn=>cookieChangedListeners.push(fn)}}
        : undefined;
    },
    declarativeNetRequest:{updateSessionRules:async()=>{}}
  };
  Object.defineProperty(globalThis,'chrome',{configurable:true,writable:true,value:mockChrome});
  try{
    await import(`../extension/background.mjs?test=${Date.now()}`);
    installed({reason:'update'});
    assert.equal(openedSetup,0);
    installed({reason:'install'});
    assert.equal(openedSetup,1);
    assert.equal(extMsgListeners.length,1);
    const onMsg=extMsgListeners[0];
    const callBg=(msg,caller=sender)=>new Promise(resolve=>onMsg(msg,caller,resolve));

    const badCaller=await callBg({protocol:1,op:'permissionsStatus'},{url:'https://evil.example/'});
    assert.equal(badCaller.ok,false);
    assert.equal(badCaller.errorCode,'UNTRUSTED_CALLER');

    const initialStatus=await callBg({protocol:1,op:'permissionsStatus'});
    assert.equal(initialStatus.ok,true);
    assert.equal(initialStatus.data.leetcodePermission,false);
    assert.equal(initialStatus.data.nativeMessagingPermission,false);
    assert.equal(cookieChangedListeners.length,0);

    const invalidScope=await callBg({protocol:1,op:'requestPermissions',args:{scope:'unknown'}});
    assert.equal(invalidScope.ok,false);
    assert.equal(invalidScope.errorCode,'INVALID_SCOPE');

    const grantLc=await callBg({protocol:1,op:'requestPermissions',args:{scope:'leetcode'}});
    assert.equal(grantLc.ok,true);
    assert.equal(grantLc.data.granted,true);
    assert.equal(grantLc.data.capabilities.leetcodePermission,true);
    assert.equal(grantLc.data.capabilities.judgeHeaderPermission,true);
    assert.equal(cookieChangedListeners.length,1);

    const grantNm=await callBg({protocol:1,op:'requestPermissions',args:{scope:'nativeMessaging'}});
    assert.equal(grantNm.ok,true);
    assert.equal(grantNm.data.capabilities.nativeMessagingPermission,true);
  }finally{
    if(prevChrome)Object.defineProperty(globalThis,'chrome',prevChrome);
    else Reflect.deleteProperty(globalThis,'chrome');
  }
});

test('start and recent ignore null ui:authWindow and non-job entries in storage',async()=>{
  const s=setup();
  await s.storage.set({'ui:authWindow':null,'misc:note':{state:'judging'}});
  const started=await s.dispatch('start',{...args,kind:'run'});
  assert.equal(started.state,'judging');
  const recent=await s.dispatch('recent',{});
  assert.equal(recent.length,1);
  assert.equal(recent[0].id,args.idempotencyKey);
});

test('allows https://cue2code.com/ and rejects insecure or lookalike origins',async()=>{
  const s=setup();
  const prodSender={...sender,url:'https://cue2code.com/practice'};
  const status=await s.dispatch('status',{},prodSender);
  assert.equal(status.isSignedIn,true);
  for(const badUrl of ['http://cue2code.com/','https://cue2code.com.evil.test/']){
    await assert.rejects(s.dispatch('status',{},{...sender,url:badUrl}),/Untrusted/);
  }
});

test('packageExtension produces browser-specific archives with the same stable version',async t=>{
  const outDir=await mkdtemp(path.join(tmpdir(),'cue2code-pack-'));
  t.after(()=>rm(outDir,{recursive:true,force:true}));
  const res=await packageExtension({outDir,syncClients:false,extraOrigins:['https://localhost:8443']});
  const sums=await readFile(res.checksumPath,'utf8');
  assert.match(sums,new RegExp(path.basename(res.cwsPath)));
  assert.match(sums,new RegExp(path.basename(res.sideloadPath)));
  assert.match(sums,new RegExp(path.basename(res.firefoxPath)));

  const cwsEntries=unzipSync(new Uint8Array(await readFile(res.cwsPath)));
  const cwsKeys=Object.keys(cwsEntries);
  assert.ok(cwsKeys.includes('manifest.json'));
  assert.equal(cwsKeys.some(k=>k.endsWith('.svg')||k.includes('.DS_Store')),false);
  const cwsManifest=JSON.parse(Buffer.from(cwsEntries['manifest.json']).toString('utf8'));
  assert.equal(cwsManifest.key,undefined);
  assert.equal(cwsManifest.name,'Cue2Code Bridge');
  assert.ok(cwsManifest.description.length<=132);
  assert.equal(cwsEntries['firefox-content.js'],undefined);
  assert.ok(cwsEntries[cwsManifest.background.service_worker]);
  assert.ok(cwsManifest.externally_connectable.matches.includes('https://cue2code.com/*'));
  for(const size of ['16','32','48','128']){
    const iconRel=cwsManifest.icons?.[size];
    assert.ok(iconRel&&cwsEntries[iconRel],`Missing packaged icon ${size}`);
    const pngHeader=Buffer.from(cwsEntries[iconRel]).subarray(0,4);
    assert.deepEqual(pngHeader,Buffer.from([0x89,0x50,0x4e,0x47]));
  }
  const cwsOrigins=Buffer.from(cwsEntries['origins.mjs']).toString('utf8');
  assert.match(cwsOrigins,/https:\/\/cue2code\.com/);

  const sideloadEntries=unzipSync(new Uint8Array(await readFile(res.sideloadPath)));
  const sideloadManifest=JSON.parse(Buffer.from(sideloadEntries['manifest.json']).toString('utf8'));
  assert.equal(typeof sideloadManifest.key,'string');
  assert.equal(res.sideloadExtensionId,'lodbloofininlhaelhppdkahkfiglmbm');
  assert.ok(sideloadManifest.externally_connectable.matches.includes('https://cue2code.com/*'));

  const ffEntries=unzipSync(new Uint8Array(await readFile(res.firefoxPath)));
  const ffManifest=JSON.parse(Buffer.from(ffEntries['manifest.json']).toString('utf8'));
  assert.equal(ffManifest.version,cwsManifest.version);
  assert.equal(ffManifest.key,undefined);
  assert.equal(ffManifest.externally_connectable,undefined);
  assert.equal(ffManifest.minimum_chrome_version,undefined);
  assert.equal(ffEntries['chromium-background.mjs'],undefined);
  assert.ok(ffEntries[ffManifest.background.page]);
  assert.equal(ffManifest.browser_specific_settings.gecko.id,'bridge@cue2code.com');
  assert.deepEqual(ffManifest.optional_host_permissions,sideloadManifest.optional_host_permissions);
  assert.deepEqual(ffManifest.optional_permissions,['cookies']);
  assert.ok(ffManifest.permissions.includes('declarativeNetRequestWithHostAccess'));
  assert.deepEqual(ffManifest.content_scripts[0].js,['firefox-content.js']);
  assert.ok(ffManifest.content_scripts[0].matches.includes('https://localhost/*'));
  assert.equal(ffManifest.content_scripts[0].all_frames,undefined);
  assert.match(Buffer.from(ffEntries['origins.mjs']).toString('utf8'),/https:\/\/localhost:8443/);
});

test('packageExtension rejects a manifest description over 132 characters',async t=>{
  const extensionDir=await mkdtemp(path.join(tmpdir(),'cue2code-pack-manifest-'));
  t.after(()=>rm(extensionDir,{recursive:true,force:true}));
  await writeFile(path.join(extensionDir,'manifest.json'),JSON.stringify({
    version:'0.4.1',
    description:'x'.repeat(133),
  }));

  await assert.rejects(
    packageExtension({extensionDir,outDir:extensionDir,syncClients:false}),
    /description must be a string of at most 132 characters/,
  );
});
