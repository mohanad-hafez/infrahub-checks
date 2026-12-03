'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {capturePreparedFix}=require('./fix_publication_capture.cjs'),{importPreparedFix}=require('./fix_publication_import.cjs'),{createNativeFixPublisher}=require('./fix_publication_native_writer.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function git(cwd,args){return cp.execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd,encoding:'utf8',timeout:120000,maxBuffer:20000000});}
async function prepare({github,context,core,artifactRoot}){
 assert.equal(context.repo.owner,'mohanad-hafez');assert.equal(context.repo.repo,'infrahub-checks');assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');fs.mkdirSync(artifactRoot,{recursive:true});
 const journal=path.join(artifactRoot,'TECHNICAL-PUBLICATION-JOURNAL.json');assert(!fs.existsSync(journal),'Inspect an earlier partial technical run');
 const events=[],record=(phase,data={})=>{events.push({at:new Date().toISOString(),phase,...data});fs.writeFileSync(journal,JSON.stringify(events,null,2));};
 const owner=context.repo.owner,repo=context.repo.repo,suffix=String(context.runId),base_ref='transport-input-base-'+suffix,head_ref='ai-bug-pipeline-transport-native-'+suffix;
 const {data:metadata}=await github.rest.repos.get({owner,repo});const {data:ref}=await github.rest.git.getRef({owner,repo,ref:'heads/'+metadata.default_branch});
 const {data:tree}=await github.rest.git.getTree({owner,repo,tree_sha:ref.object.sha});const attributes=tree.tree.filter(x=>x.type==='blob'&&/^(README(?:\.md)?|LICENSE(?:\.md|\.txt)?|COPYING)$/i.test(x.path));assert(attributes.some(x=>/^README/.test(x.path)));assert(attributes.some(x=>/^LICENSE|^COPYING/.test(x.path)));
 const {data:baseTree}=await github.rest.git.createTree({owner,repo,tree:[...attributes.map(({path,mode,sha})=>({path,mode,type:'blob',sha})),{path:'native-readiness/value.txt',mode:'100644',type:'blob',content:'value = 0\n'},{path:'native-readiness/protected.txt',mode:'100644',type:'blob',content:'Protected technical transport input.\n'}]});
 const {data:base}=await github.rest.git.createCommit({owner,repo,message:'Prepare isolated transport base',tree:baseTree.sha,parents:[]});
 record('base_ref_pending',{base_ref,sha:base.sha});await github.rest.git.createRef({owner,repo,ref:'refs/heads/'+base_ref,sha:base.sha});record('base_ref_created');
 const {data:inputTree}=await github.rest.git.createTree({owner,repo,base_tree:baseTree.sha,tree:[{path:'native-readiness/input.txt',mode:'100644',type:'blob',content:'Technical transport check only.\n'}]});
 const {data:head}=await github.rest.git.createCommit({owner,repo,message:'Prepare isolated transport input',tree:inputTree.sha,parents:[base.sha]});
 record('head_ref_pending',{head_ref,sha:head.sha});await github.rest.git.createRef({owner,repo,ref:'refs/heads/'+head_ref,sha:head.sha});record('head_ref_created');
 record('fixture_pr_pending',{base_ref,head_ref});const {data:pr}=await github.rest.pulls.create({owner,repo,title:'Transport check',body:'Native transport check.',head:head_ref,base:base_ref,draft:true});record('fixture_pr_created',{pr_number:pr.number,url:pr.html_url});
 const binding={repository:owner+'/'+repo,pr_number:pr.number,issue_number:pr.number,run_id:context.runId,run_attempt:1,controller_commit:context.sha,input_head:head.sha,input_base:base.sha,head_ref,base_ref,replication_tests:[{path:'native-readiness/protected.txt',mode:'100644',git_blob:baseTree.tree.find(x=>x.path==='native-readiness/protected.txt').sha}]};
 fs.writeFileSync(path.join(artifactRoot,'TECHNICAL-INPUT.json'),JSON.stringify({binding,default_branch:metadata.default_branch,default_unchanged:ref.object.sha,pr,kind:'Controller-created transport fixture. No genuine bug, agent test, approval marker or source task completion.'},null,2),{flag:'wx'});core.setOutput('head_ref',head_ref);
}
async function capture({actionsDir,sourceRoot,artifactRoot,expectedHashes}){
 const input=JSON.parse(fs.readFileSync(path.join(artifactRoot,'TECHNICAL-INPUT.json'))),binding=input.binding;
 for(const [name,digest]of Object.entries(expectedHashes))assert.equal(hash(fs.readFileSync(path.join(actionsDir,name))),digest,'Pinned native module changed');
 assert.equal(git(sourceRoot,['rev-parse','HEAD']).trim(),binding.input_head);assert.equal(git(sourceRoot,['branch','--show-current']).trim(),binding.head_ref);
 git(sourceRoot,['config','user.name','Local transport check']);git(sourceRoot,['config','user.email','transport-check@example.invalid']);
 for(let n=1;n<=3;n++){fs.writeFileSync(path.join(sourceRoot,'native-readiness/value.txt'),'value = '+n+'\n');git(sourceRoot,['add','native-readiness/value.txt']);git(sourceRoot,['commit','-m','Technical prepared change '+n]);}
 const record=await capturePreparedFix({cwd:sourceRoot,binding,artifactRoot,outputDir:path.join(artifactRoot,'native-publication-prepared'),exporters:{generateGitPatch:require(path.join(actionsDir,'generate_git_patch.cjs')).generateGitPatch,generateGitBundle:require(path.join(actionsDir,'generate_git_bundle.cjs')).generateGitBundle}});assert.equal(record.commits.length,3);
}
async function publish({github,context,actionsDir,consumerRoot,artifactRoot,expectedHashes,compiledPushConfig}){
 const input=JSON.parse(fs.readFileSync(path.join(artifactRoot,'TECHNICAL-INPUT.json'))),binding=input.binding,captureDir=path.join(artifactRoot,'native-publication-prepared'),record=JSON.parse(fs.readFileSync(path.join(captureDir,'prepared-fix.json'))),eventsFile=path.join(artifactRoot,'TECHNICAL-PUBLICATION-JOURNAL.json'),events=JSON.parse(fs.readFileSync(eventsFile));
 const journal=(phase,data={})=>{events.push({at:new Date().toISOString(),phase,...data});fs.writeFileSync(eventsFile,JSON.stringify(events,null,2));};
 assert.equal(events.at(-1).phase,'fixture_pr_created');assert.equal(git(consumerRoot,['rev-parse','HEAD']).trim(),binding.input_head);
 let objectExists=true;try{git(consumerRoot,['cat-file','-e',record.source_tip+'^{commit}']);}catch{objectExists=false;}assert.equal(objectExists,false,'Independent receiver already has prepared objects');
 const imported=importPreparedFix({cwd:consumerRoot,captureDir,expectedBinding:binding});assert.equal(imported.commit_count,3);journal('independent_import_verified',{input_head:binding.input_head,source_tip:record.source_tip,tree:record.source_tree});
 const config={...compiledPushConfig,target:String(binding.pr_number)},publisher=createNativeFixPublisher({actionsDir,expectedHashes,config,expectedConfigSha256:hash(Buffer.from(JSON.stringify(config))),captureDir,binding});
 const previous=process.cwd();let result;
 try{process.chdir(consumerRoot);journal('native_push_pending',{delivery_uncertain:true});result=await publisher({type:'push_to_pull_request_branch',repo:binding.repository,pull_request_number:binding.pr_number,branch:binding.head_ref});journal('native_push_returned',{result});}
 catch(error){journal('native_push_requires_inspection',{error:error.message,delivery_uncertain:true,replay_allowed:false});throw error;}
 finally{process.chdir(previous);}
 assert.equal(result.success,true);assert(!result.fallback_used&&!result.review_pr&&!result.skipped);assert.equal(result.number,binding.pr_number);assert.equal(result.branch_name,binding.head_ref);
 const owner=context.repo.owner,repo=context.repo.repo,{data:pr}=await github.rest.pulls.get({owner,repo,pull_number:binding.pr_number});assert.equal(pr.head.sha,result.commit_sha);assert.equal(pr.head.ref,binding.head_ref);assert.equal(pr.base.ref,binding.base_ref);assert.equal(pr.body,'Native transport check.');
 const {data:comparison}=await github.rest.repos.compareCommitsWithBasehead({owner,repo,basehead:binding.input_head+'...'+pr.head.sha,per_page:100});assert.equal(comparison.total_commits,3);assert.equal(comparison.commits.length,3);
 const published=[];for(let n=0;n<comparison.commits.length;n++){const item=comparison.commits[n],{data:commit}=await github.rest.repos.getCommit({owner,repo,ref:item.sha});assert.equal(commit.commit.verification.verified,true);assert.equal(commit.commit.message.trim(),record.commits[n].message.trim());assert.deepEqual(commit.parents.map(x=>x.sha),[n===0?binding.input_head:comparison.commits[n-1].sha]);published.push(commit);}
 assert.equal(published.at(-1).commit.tree.sha,record.source_tree);const {data:defaultRef}=await github.rest.git.getRef({owner,repo,ref:'heads/'+input.default_branch});assert.equal(defaultRef.object.sha,input.default_unchanged);
 const comments=await github.paginate(github.rest.issues.listComments,{owner,repo,issue_number:pr.number,per_page:100});assert(comments.some(x=>x.user.login==='github-actions[bot]'&&x.body.includes(pr.head.sha)),'Native activation commit-link comment missing');
 fs.writeFileSync(path.join(artifactRoot,'NATIVE-PUBLICATION-READINESS.json'),JSON.stringify({at:new Date().toISOString(),run_id:context.runId,pr_number:pr.number,pr_url:pr.html_url,kind:'Technical native signed publication only. No model, genuine bug-fix/test approval, source reviewer or full scientific comparison.',input,imported,record,native_result:result,actual_pr:pr,published_commits:published,actual_comments:comments,default_unchanged:true,actual_pinned_native_factory_executed:true,actual_signed_commit_count:3,actual_tree_matches_capture:true,protected_input_unchanged:true,scientific_trials:0,model_calls:0,source_security_verdict_claimed:false,source_reviewer_callback_claimed:false},null,2),{flag:'wx'});journal('native_publication_verified',{head_sha:pr.head.sha,delivery_uncertain:false});
 journal('fixture_close_pending',{pr_number:pr.number});await github.rest.pulls.update({owner,repo,pull_number:pr.number,state:'closed'});const {data:closed}=await github.rest.pulls.get({owner,repo,pull_number:pr.number});assert.equal(closed.state,'closed');assert.equal(closed.merged,false);journal('fixture_closed',{pr_number:pr.number});
}
module.exports={prepare,capture,publish};
