'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {validateBinding}=require('./fix_publication_capture.cjs');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function stageCanonicalTransport({captureDir,canonicalRoot,record}){
 assert(fs.lstatSync(canonicalRoot).isDirectory()&&!fs.lstatSync(canonicalRoot).isSymbolicLink(),'Use the actual native artifact directory');
 const result={};
 assert.equal(record.transport.length,2);
 for(const file of record.transport){
  assert(['patch','bundle'].includes(file.kind)&&!result[file.kind]);assert(new RegExp('^aw-[a-zA-Z0-9_.-]+\\.'+file.kind+'$').test(file.name));
  const source=path.join(captureDir,file.name),target=path.join(canonicalRoot,file.name);assert(fs.lstatSync(source).isFile());const bytes=fs.readFileSync(source);assert.equal(bytes.length,file.bytes);assert.equal(digest(bytes),file.sha256);
  if(fs.existsSync(target)){assert(fs.lstatSync(target).isFile(),'Canonical transport is not a regular file');assert.equal(digest(fs.readFileSync(target)),file.sha256,'Canonical native artifact differs from the checked capture');}
  else fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
  result[file.kind]=target;
 }
 return result;
}
function createNativeFixPublisher({actionsDir,expectedHashes,config,expectedConfigSha256,captureDir,binding}){
 validateBinding(binding);assert.equal(typeof config,'object');assert(config&&!Array.isArray(config));assert.equal(digest(Buffer.from(JSON.stringify(config))),expectedConfigSha256,'Native publisher policy differs from the frozen compiled source config');
 assert.notEqual(config.signed_commits,false,'Do not disable native signing');assert.equal(config.max,5,'Preserve source push limit');
 for(const file of ['push_to_pull_request_branch.cjs','push_signed_commits.cjs','resolve_transport_paths.cjs','transport_integrity.cjs']){
  assert.match(expectedHashes[file]||'',/^[a-f0-9]{64}$/);assert.equal(digest(fs.readFileSync(path.join(actionsDir,file))),expectedHashes[file],'Pinned native publisher module changed: '+file);
 }
 return async message=>{
  assert.deepEqual(message,{type:'push_to_pull_request_branch',repo:binding.repository,pull_request_number:binding.pr_number,branch:binding.head_ref},'Use only the trusted source PR target');
  const record=JSON.parse(fs.readFileSync(path.join(captureDir,'prepared-fix.json'),'utf8'));assert.deepEqual(record.binding,binding);
  const staged=stageCanonicalTransport({captureDir,canonicalRoot:'/tmp/gh-aw',record});
  const resolved=require(path.join(actionsDir,'resolve_transport_paths.cjs')).resolveTransportPaths(message,binding.repository);
  assert.equal(resolved.patchPath,staged.patch);assert.equal(resolved.bundlePath,staged.bundle,'Native publisher did not select the checked bundle');
  // setupGlobals must already have installed the normal trusted Actions clients.
  // Keep the complete native factory, including transport integrity, protections,
  // signed commit replay, race checks, activation comment and fallback handling.
  const handler=await require(path.join(actionsDir,'push_to_pull_request_branch.cjs')).main(config);
  return handler(message,undefined);
 };
}
function createNativeFixIssueLink({actionsDir,expectedSha256,config,expectedConfigSha256,binding}){
 validateBinding(binding);assert.equal(digest(Buffer.from(JSON.stringify(config))),expectedConfigSha256,'Issue-link policy differs from the frozen common source compatibility config');
 assert.equal(String(config.target),String(binding.issue_number));assert.equal(config.max,3);assert.equal(config.discussions,false);
 assert.match(expectedSha256,/^[a-f0-9]{64}$/);assert.equal(digest(fs.readFileSync(path.join(actionsDir,'add_comment.cjs'))),expectedSha256,'Pinned native comment publisher changed');
 return async message=>{
  assert.equal(message.issue_number,binding.issue_number);assert.equal(typeof message.body,'string');
  const handler=await require(path.join(actionsDir,'add_comment.cjs')).main(config);
  const result=await handler({type:'add_comment',repo:binding.repository,item_number:binding.issue_number,body:message.body},undefined);
  assert.equal(result.success,true);assert(!result.staged&&!result.skipped);assert.equal(result.itemNumber,binding.issue_number);assert.equal(result.repo,binding.repository);assert.equal(result.isDiscussion,false);
  return{id:Number(result.commentId)};
 };
}
module.exports={createNativeFixPublisher,createNativeFixIssueLink,stageCanonicalTransport};
