'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {validateBinding}=require('./fix_publication_capture.cjs');
function git(cwd,args){return cp.execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','--no-pager',...args],{cwd,encoding:'utf8',timeout:120000,maxBuffer:64000000,env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat'}});}
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function entry(cwd,ref,file){return git(cwd,['ls-tree','-z',ref,'--',file]);}
// Import objects only. The caller must still obtain the unchanged native security
// verdict and enforce source publication gates before any GitHub write.
function importPreparedFix({cwd,captureDir,expectedBinding}){
 validateBinding(expectedBinding);
 const record=JSON.parse(fs.readFileSync(path.join(captureDir,'prepared-fix.json'),'utf8'));
 assert.equal(record.version,1);assert.deepEqual(record.binding,expectedBinding,'Capture belongs to a different input or run');
 assert.equal(record.publication_attempted,false);assert.equal(record.native_security_verdict_supplied,false);
 assert.match(record.source_tip,/^[a-f0-9]{40}$/);assert.match(record.source_tree,/^[a-f0-9]{40}$/);
 assert(Array.isArray(record.commits)&&record.commits.length>0);assert.equal(record.commits.at(-1).sha,record.source_tip);
 assert(Array.isArray(record.transport)&&record.transport.length===2);
 const root=fs.realpathSync(cwd),gitRoot=fs.realpathSync(git(cwd,['rev-parse','--absolute-git-dir']).trim()),relative=path.relative(root,gitRoot);
 assert.equal(fs.realpathSync(git(cwd,['rev-parse','--show-toplevel']).trim()),root);
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),'Use an isolated complete checkout');
 assert.equal(git(cwd,['rev-parse','HEAD']).trim(),expectedBinding.input_head,'Consumer is not at the pre-agent input');
 assert.equal(git(cwd,['status','--porcelain=v1','-z','--untracked-files=all']),'','Consumer checkout is dirty');
 const branch=git(cwd,['symbolic-ref','-q','HEAD']).trim();
 const files={};
 for(const file of record.transport){
  assert(['patch','bundle'].includes(file.kind)&&!files[file.kind],'Unexpected or duplicate transport');
  assert(new RegExp('^aw-[a-zA-Z0-9_.-]+\\.'+file.kind+'$').test(file.name),'Invalid transport filename');
  const location=path.join(captureDir,file.name);assert(fs.lstatSync(location).isFile(),'Transport must be a regular file');
  const bytes=fs.readFileSync(location);assert.equal(bytes.length,file.bytes);assert.equal(digest(bytes),file.sha256,'Transport bytes changed');files[file.kind]=location;
 }
 assert(files.bundle&&files.patch);
 git(cwd,['bundle','verify',files.bundle]);
 const heads=git(cwd,['bundle','list-heads',files.bundle]).trim().split('\n').filter(Boolean).map(line=>{const at=line.indexOf(' ');return{sha:line.slice(0,at),ref:line.slice(at+1)};});
 assert.deepEqual(heads,record.bundle_heads,'Bundle refs changed');assert(heads.some(x=>x.sha===record.source_tip));
 git(cwd,['fetch','--no-tags','--no-write-fetch-head',files.bundle,record.source_tip]);
 git(cwd,['merge-base','--is-ancestor',expectedBinding.input_head,record.source_tip]);
 assert.equal(git(cwd,['rev-parse',record.source_tip+'^{tree}']).trim(),record.source_tree,'Prepared tree mismatch');
 const ids=git(cwd,['rev-list','--reverse','--topo-order',expectedBinding.input_head+'..'+record.source_tip]).trim().split('\n').filter(Boolean);
 const actual=ids.map(sha=>({sha,parents:git(cwd,['show','-s','--format=%P',sha]).trim().split(' ').filter(Boolean),message:git(cwd,['show','-s','--format=%B',sha])}));
 assert.deepEqual(actual,record.commits,'Prepared commits or messages mismatch');
 assert.deepEqual(git(cwd,['diff','--name-only','--no-renames','-z',expectedBinding.input_head,record.source_tip,'--']).split('\0').filter(Boolean),record.changed_paths);
 for(const file of expectedBinding.replication_tests){
  const trusted=file.mode+' blob '+file.git_blob+'\t'+file.path+'\0';
  assert.equal(entry(cwd,expectedBinding.input_head,file.path),trusted,'Consumer protected test differs from binding');
  assert.equal(entry(cwd,record.source_tip,file.path),trusted,'Prepared fix changed the approved test');
 }
 assert.equal(git(cwd,['rev-parse','HEAD']).trim(),expectedBinding.input_head);
 assert.equal(git(cwd,['symbolic-ref','-q','HEAD']).trim(),branch);
 assert.equal(git(cwd,['status','--porcelain=v1','-z','--untracked-files=all']),'');
 return{version:1,input_head:expectedBinding.input_head,source_tip:record.source_tip,source_tree:record.source_tree,commit_count:ids.length,objects_imported:true,checkout_unchanged:true,replication_tests_unchanged:true,publication_attempted:false,security_approval_required:true,source_checks_required:true};
}
module.exports={importPreparedFix};
