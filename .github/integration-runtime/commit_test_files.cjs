'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict'),{execFileSync}=require('child_process');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function isTestPath(p){return typeof p==='string'&&!/[\\\x00-\x1f]/.test(p)&&!p.split('/').some(x=>!x||x==='.'||x==='..')&&(/^(backend\/tests\/.+\.py)$/.test(p)||/^frontend\/app\/.+\.(test|spec)\.(ts|tsx|js|jsx)$/.test(p));}
function commitTests(root,request,receipt){
 assert(!fs.existsSync(receipt),'Prior commit receipt must be inspected, not replayed');
 assert(Number.isSafeInteger(request.issue_number)&&request.issue_number>0,'Invalid issue number');assert.match(request.expected_parent,/^[a-f0-9]{40}$/);
 assert(Array.isArray(request.files)&&request.files.length>0,'Missing selected test files');
 const resolved=fs.realpathSync(root),git=(...a)=>execFileSync('git',['-C',resolved,...a],{encoding:'utf8',maxBuffer:8*1024*1024});
 assert(!path.resolve(receipt).startsWith(resolved+path.sep),'Receipt must stay outside the source repository');
 assert.equal(fs.realpathSync(git('rev-parse','--show-toplevel').trim()),resolved,'Wrong source root');assert.equal(git('rev-parse','HEAD').trim(),request.expected_parent,'Parent changed before commit');
 const branch=git('branch','--show-current').trim();assert(branch.length<=50&&new RegExp('^ai-bug-pipeline-'+request.issue_number+'-[a-z0-9-]+$').test(branch),'Wrong source working branch');
 assert.equal(git('diff','--cached','--name-only'),'', 'Index already contains staged changes');
 const seen=new Set();for(const f of request.files){assert(isTestPath(f.path),'Only source test files may be committed');assert(!seen.has(f.path),'Duplicate selected test');seen.add(f.path);assert.match(f.sha256,/^[a-f0-9]{64}$/);const target=path.resolve(resolved,f.path);assert(target.startsWith(resolved+path.sep));assert(fs.lstatSync(target).isFile()&&!fs.lstatSync(target).isSymbolicLink(),'Linked or non-file test');assert.equal(fs.realpathSync(target),target,'Linked parent directory');assert.equal(hash(fs.readFileSync(target)),f.sha256,'Selected test bytes changed');}
 const message='test: add failing test for #'+request.issue_number,record={started_at:new Date().toISOString(),state:'pending',branch,expected_parent:request.expected_parent,message,files:request.files,explicit_remote_git_commands:0};fs.writeFileSync(receipt,JSON.stringify(record,null,2),{flag:'wx'});
 try{
  git('add','--',...request.files.map(x=>x.path));const staged=git('diff','--cached','--name-only','-z').split('\0').filter(Boolean).sort();assert.deepEqual(staged,[...seen].sort(),'Staged scope differs from selected tests');
  record.stage='commit_pending';fs.writeFileSync(receipt,JSON.stringify(record,null,2));
  // Preserve native hooks, identity and signing settings. Never replace these
  // with historical author metadata or disable checks to obtain a success.
  record.stdout=git('commit','-m',message);
  record.commit=git('rev-parse','HEAD').trim();assert.equal(git('rev-parse','HEAD^').trim(),request.expected_parent);assert.equal(git('log','-1','--format=%B').trim(),message);
  const changed=git('diff-tree','--no-commit-id','--name-only','-r','-z','HEAD').split('\0').filter(Boolean).sort();assert.deepEqual(changed,[...seen].sort(),'Committed scope differs from selected tests');
  for(const f of request.files){const bytes=execFileSync('git',['-C',resolved,'cat-file','blob','HEAD:'+f.path],{maxBuffer:8*1024*1024});assert.equal(hash(bytes),f.sha256,'Committed bytes differ from verified test');}
  record.state='confirmed';record.tree=git('rev-parse','HEAD^{tree}').trim();record.finished_at=new Date().toISOString();
 }catch(e){record.state='failed_or_uncertain';record.error=String(e.stderr||e.message).slice(0,2000);record.finished_at=new Date().toISOString();throw e;}
 finally{fs.writeFileSync(receipt,JSON.stringify(record,null,2));}
 return record;
}
if(require.main===module){const[root,requestFile,receipt]=process.argv.slice(2);assert(root&&requestFile&&receipt);console.log(JSON.stringify(commitTests(root,JSON.parse(fs.readFileSync(requestFile)),receipt)));}
module.exports={commitTests,isTestPath};
