'use strict';
const fs=require('fs'),path=require('path'),cp=require('child_process'),crypto=require('crypto');
const {commitTests,isTestPath}=require('./commit_test_files.cjs');
async function orchestrate(io){
 const record={started_at:new Date(io.now()).toISOString(),status:'running',phases:[],code:[]};let previous='';
 const save=()=>io.save(structuredClone(record));
 const budget=()=>{if(io.now()>=io.deadline)throw Error('Source sixty-minute deadline reached');};
 async function model(kind,context){
  budget();const row={kind,started_at:new Date(io.now()).toISOString()};record.phases.push(row);save();
  try{await io.model({kind,context,resume:kind==='publish'});row.status='returned';}catch(e){row.status='failed';row.error=e.message;throw e;}finally{row.finished_at=new Date(io.now()).toISOString();save();}
  const raw=io.outputs();if(!raw.startsWith(previous))throw Error('Native output history changed');previous=raw;
  return raw.split(/\r?\n/).filter(x=>x.trim()).map(x=>{const r=JSON.parse(x);if(!r||typeof r.type!=='string')throw Error('Invalid native output');return{...r,type:r.type.replaceAll('-','_')};});
 }
 try{
  const prepared=await model('write-and-check',null);
  if(prepared.some(x=>['create_pull_request','push_to_pull_request_branch'].includes(x.type)))throw Error('Publication requested before the direct commit');
  const handoffs=prepared.filter(x=>x.type==='record_test_ready');
  if(!handoffs.length){
   // The source explicitly permits reporting failure after unsuccessful test attempts.
   // Keep that outcome; do not manufacture a test, handoff or completion marker.
   if(!prepared.some(x=>['add_comment','report_incomplete','noop'].includes(x.type)))throw Error('Missing test handoff or source failure report');
   record.status='source_returned_without_test';record.finished_at=new Date(io.now()).toISOString();save();return record;
  }
  if(handoffs.length!==1||typeof handoffs[0].completion!=='string')throw Error('Ambiguous test handoff');
  if(prepared.some(x=>['noop','report_incomplete'].includes(x.type)))throw Error('Test handoff contradicts incomplete result');
  const request=JSON.parse(handoffs[0].completion);budget();
  const code={started_at:new Date(io.now()).toISOString()};record.code.push(code);save();
  code.result=await io.code(request);code.finished_at=new Date(io.now()).toISOString();save();
  const final=await model('publish',code.result);
  if(final.filter(x=>x.type==='record_test_ready').length!==1)throw Error('Repeated test handoff');
  if(final.some(x=>['noop','report_incomplete'].includes(x.type)))throw Error('Source test task remained incomplete');
  const prs=final.filter(x=>x.type==='create_pull_request');if(prs.length!==1)throw Error('Expected one native draft PR request');
  record.final_checks=await io.verifyFinal(prs[0],final,code.result);
  record.status='publication_requested';record.finished_at=new Date(io.now()).toISOString();save();return record;
 }catch(e){record.status='failed';record.error=e.message;record.finished_at=new Date(io.now()).toISOString();save();throw e;}
}
async function main(argv=process.argv.slice(2)){
 const [command,...args]=argv,at=args.indexOf('--prompt-file');if(!command||at<0||!args[at+1])throw Error('Missing native prompt binding');
 const source=process.env.TEST_COMMIT_SOURCE_ROOT,queue=process.env.GH_AW_SAFE_OUTPUTS,planPath=process.env.TEST_COMMIT_FROZEN_PLAN;
 if(!source||!queue||!planPath||process.env.GH_AW_ENGINE_CWD!==source)throw Error('Missing exact source directory or trusted frozen plan');
 const plan=JSON.parse(fs.readFileSync(planPath));
 if(!Number.isSafeInteger(plan.issue_number)||plan.issue_number<1||!/^460d724631b0397601d5b869e214ac6ac1c15ff1$/.test(plan.source_ref)||plan.repository!=='mohanad-hafez/infrahub-checks')throw Error('Wrong frozen workload');
 const config=JSON.parse(fs.readFileSync(process.env.GH_AW_AWF_CONFIG_PATH));
 if(config.container.agentTimeout!==60||config.apiProxy.maxRuns!==160||config.apiProxy.modelFallback?.enabled!==false||config.apiProxy.enableTokenSteering!==false)throw Error('Common source runtime differs');
 if(fs.existsSync(queue)&&fs.readFileSync(queue,'utf8').trim())throw Error('Prior source output queue exists');
 const git=(...a)=>cp.execFileSync('git',['-C',source,...a],{encoding:'utf8',maxBuffer:8*1024*1024}).trim();
 if(git('rev-parse','HEAD')!==plan.source_ref)throw Error('Source parent changed');
 const original=fs.readFileSync(args[at+1],'utf8'),dir='/tmp/gh-aw/test-commit-controller',deadline=Date.now()+3600000,session=crypto.randomUUID();fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'conversation.json'),JSON.stringify({session_id:session}),{flag:'wx'});
 const {phaseArguments}=require('./lock_phase_controller.cjs');
 const model=async phase=>{
  const promptFile=path.join(dir,phase.kind+'-prompt.txt');
  const instruction=phase.resume?'The workflow committed exactly the test files you selected. Continue the same source task at Step10. Do not repeat Step9, change test bytes or create another commit. Prepare the native draft PR and issue-link comment with all source-required evidence. Actual direct-commit result:\n'+JSON.stringify(phase.context):'Follow the complete initial test task through Step8, including reading source guidance, designing the real test, observing its expected assertion failure, and formatting/linting. Stop immediately before Step9 Git add/commit. Call record_test_ready once with completion containing a JSON string {files:[{path,sha256}]}. Include only the actual test files you finished, with SHA256 of their current bytes. Do not commit, push, request a PR or declare AGENT_TEST_COMPLETE yet. The workflow will execute only Step9 directly, then resume this exact conversation for Step10. Keep the original three-attempt failure handling if the test cannot be made to fail for the right reason.';
  fs.writeFileSync(promptFile,(phase.resume?'':original+'\n\n')+'## Workflow-controlled phase\n'+instruction+'\n',{flag:'wx'});
  const offset=fs.existsSync(queue)?fs.statSync(queue).size:0,started=Date.now();
  const child=cp.spawnSync(process.execPath,[path.join(__dirname,'lock_native_phase_harness.cjs'),command,...phaseArguments(args,promptFile,session,phase.resume)],{cwd:source,env:{...process.env,GH_AW_PHASE_SAFE_OUTPUT_OFFSET:String(offset),GH_AW_HARNESS_MAX_RETRIES:'0'},stdio:'inherit',timeout:Math.max(1,deadline-Date.now()),killSignal:'SIGTERM'});
  const {captureNativeTelemetry,verifyNativeTelemetry}=require('./lock_phase_evidence.cjs');let evidence;try{evidence=captureNativeTelemetry(dir,phase.kind);}catch(e){if(!child.error&&child.status===0)throw e;}
  if(child.error)throw child.error;if(child.status!==0)throw Error('Native test phase failed: '+String(child.status||child.signal));verifyNativeTelemetry(evidence,{notBeforeMs:started,strategy:phase.resume?'resume':'restart'});
 };
 const code=async request=>{
  if(!request||Object.keys(request).some(k=>k!=='files')||!Array.isArray(request.files)||!request.files.length)throw Error('Invalid selected test declaration');
  for(const p of git('diff','--name-only',plan.source_ref).split(/\r?\n/).filter(Boolean))if(!isTestPath(p))throw Error('Out-of-scope source edit: '+p);
  const selected=new Set(request.files.map(x=>x.path));
  for(const p of git('ls-files','--others','--exclude-standard').split(/\r?\n/).filter(Boolean))if(!p.startsWith('.agent-tmp/')&&!selected.has(p))throw Error('Unselected new source file: '+p);
  const result=commitTests(source,{issue_number:plan.issue_number,expected_parent:plan.source_ref,files:request.files},path.join(dir,'commit.json'));
  return{commit:result.commit,tree:result.tree,branch:result.branch,message:result.message,files:result.files,direct_model_calls:0};
 };
 const verifyFinal=async(pr,outputs,committed)=>{
  if(git('rev-parse','HEAD')!==committed.commit)throw Error('Model changed the committed test after handoff');
  if(git('diff','--name-only').split(/\r?\n/).filter(Boolean).length)throw Error('Uncommitted tracked edits after publication request');
  if(pr.branch!==committed.branch)throw Error('Native PR uses a different source branch');
  // The native publisher takes its base from the frozen safe-output configuration.
  // Its ordinary create-pull-request intent need not contain a base field.
  if((pr.base!==undefined&&pr.base!==plan.base_branch)||(pr.base_branch!==undefined&&pr.base_branch!==plan.base_branch))throw Error('Native PR declares a different base');
  if(typeof pr.body!=='string'||!pr.body.includes('AGENT_TEST_COMPLETE')||!pr.body.includes('Failure reason')||!pr.body.includes('Replication test'))throw Error('Missing source PR evidence');
  if(!outputs.some(x=>x.type==='add_comment'))throw Error('Missing source issue-link comment request');
  return{commit:committed.commit,branch:pr.branch,configured_base:plan.base_branch,test_bytes_bound:true,requires_independent_readback:true};
 };
 return orchestrate({now:Date.now,deadline,model,code,verifyFinal,outputs:()=>fs.existsSync(queue)?fs.readFileSync(queue,'utf8'):'',save:r=>fs.writeFileSync(path.join(dir,'RESULT.json'),JSON.stringify(r,null,2))});
}
if(require.main===module)main().catch(e=>{process.stderr.write('test-commit-controller: '+e.message+'\n');process.exitCode=1;});
module.exports={orchestrate,main};
