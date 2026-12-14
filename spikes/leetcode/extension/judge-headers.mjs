const ruleId=1;
const aocRuleId=2;
const extensionHost=/^(?:[a-p]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;

export function judgeHeaderRule(endpoint,extensionId){
  const match=/^\/problems\/([a-z0-9-]+)\/(interpret_solution|submit)\/$/.exec(endpoint);
  if(!match||!extensionHost.test(extensionId))throw new Error('Unsupported judge header scope');
  return {
    id:ruleId,priority:1,
    action:{type:'modifyHeaders',requestHeaders:[
      {header:'Origin',operation:'set',value:'https://leetcode.com'},
      {header:'Referer',operation:'set',value:`https://leetcode.com/problems/${match[1]}/`}
    ]},
    condition:{
      urlFilter:`|https://leetcode.com${endpoint}|`,
      initiatorDomains:[extensionId],requestMethods:['post'],resourceTypes:['xmlhttprequest']
    }
  };
}

export function aocHeaderRule(endpoint,extensionId){
  const match=/^\/2026\/day\/([1-9]|1\d|2[0-5])\/answer$/.exec(endpoint);
  if(!match||!extensionHost.test(extensionId))throw new Error('Unsupported AoC header scope');
  return {
    id:aocRuleId,priority:1,
    action:{type:'modifyHeaders',requestHeaders:[
      {header:'Origin',operation:'set',value:'https://adventofcode.com'},
      {header:'Referer',operation:'set',value:`https://adventofcode.com/2026/day/${match[1]}`}
    ]},
    condition:{
      urlFilter:`|https://adventofcode.com${endpoint}|`,
      initiatorDomains:[extensionId],requestMethods:['post'],resourceTypes:['xmlhttprequest']
    }
  };
}

// One short-lived rule at a time, limited to our worker's exact judge URL.
// Requests from normal tabs and other extensions never match this initiator.
export class JudgeHeaders{
  constructor({netRequest,extensionId}){
    this.netRequest=netRequest;this.extensionId=extensionId;this.queue=Promise.resolve();
    this.cleanupFailed=false;
  }
  run(endpoint,method,send){
    if(method!=='POST'||!/^\/problems\/[a-z0-9-]+\/(interpret_solution|submit)\/$/.test(endpoint))return send();
    const execute=async()=>{
      const rule=judgeHeaderRule(endpoint,this.extensionId);
      // Replacing the fixed ID also clears a rule left by worker termination.
      await this.netRequest.updateSessionRules({removeRuleIds:[ruleId],addRules:[rule]});
      try{return await send();}
      finally{
        // A cleanup failure must never hide an already received remote judge ID.
        try{await this.netRequest.updateSessionRules({removeRuleIds:[ruleId]});this.cleanupFailed=false;}
        catch{this.cleanupFailed=true;}
      }
    };
    const result=this.queue.then(execute,execute);
    this.queue=result.catch(()=>{});
    return result;
  }
  runAoc(endpoint,method,send){
    if(method!=='POST'||!/^\/2026\/day\/([1-9]|1\d|2[0-5])\/answer$/.test(endpoint))return send();
    const execute=async()=>{
      const rule=aocHeaderRule(endpoint,this.extensionId);
      await this.netRequest.updateSessionRules({removeRuleIds:[aocRuleId],addRules:[rule]});
      try{return await send();}
      finally{
        try{await this.netRequest.updateSessionRules({removeRuleIds:[aocRuleId]});this.cleanupFailed=false;}
        catch{this.cleanupFailed=true;}
      }
    };
    const result=this.queue.then(execute,execute);
    this.queue=result.catch(()=>{});
    return result;
  }
}
