'use strict';
const fs=require('fs'),path=require('path'),cp=require('child_process'),crypto=require('crypto'),assert=require('assert/strict');
function importSource(source,manifest,receipt){
 assert(!fs.existsSync(receipt),'Prior source import requires inspection');
 const git=(a,cwd=source)=>cp.execFileSync('git',a,{cwd,encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}).trim();
 assert.equal(git(['rev-parse','HEAD']),manifest.source_ref);assert.equal(git(['status','--porcelain']), '');
 const input=path.join(process.env.RUNNER_TEMP,'test-commit-source-inputs');fs.mkdirSync(input,{recursive:false});
 const received=[];
 for(const x of manifest.assets){
  const file=path.join(input,x.name);cp.execFileSync('curl',['--fail','--location','--retry','0',x.url,'--output',file],{stdio:'inherit',timeout:180000});
  const b=fs.readFileSync(file);assert.equal(b.length,x.bytes);assert.equal(crypto.createHash('sha256').update(b).digest('hex'),x.sha256);
  received.push({name:x.name,bytes:b.length,sha256:x.sha256});
 }
 const donor=path.join(input,'source-history');git(['clone','--no-checkout','--branch','captured-source',path.join(input,'source-versioned-history.bundle'),donor],input);
 const shallow=git(['rev-parse','--is-shallow-repository'])==='true';
 git(['fetch',...(shallow?['--unshallow']:[]),'--no-tags',donor,'refs/heads/captured-source:refs/integration-input/captured-source']);
 git(['fetch','--no-tags',donor,'refs/tags/*:refs/tags/*']);
 assert.equal(git(['rev-parse','--is-shallow-repository']),'false');
 assert.equal(git(['rev-list','--count','HEAD']),String(manifest.ancestor_commits));
 assert.equal(git(['describe','--tags','--long','--match','infrahub-v*']),manifest.describe);
 assert.equal(git(['rev-parse','HEAD^{tree}']),manifest.source_tree);
 for(const sub of manifest.submodules){
  const dest=path.join(source,sub.path);assert(!fs.existsSync(path.join(dest,'.git')),'Unexpected prior submodule');
  git(['clone','--branch','captured-source',path.join(input,sub.bundle),dest],input);
  assert.equal(git(['rev-parse','HEAD'],dest),sub.commit);assert.equal(git(['status','--porcelain'],dest),'');
  if(sub.describe)assert.equal(git(['describe','--tags','--long','--match','v*'],dest),sub.describe);
 }
 git(['submodule','absorbgitdirs']);
 assert.equal(git(['status','--porcelain']),'');
 // Keep native Git identity/hooks/credential configuration. Only bind the allowed origin.
 git(['remote','set-url','origin','https://github.com/'+manifest.repository+'.git']);
 const result={at:new Date().toISOString(),source_ref:manifest.source_ref,source_tree:manifest.source_tree,ancestor_commits:manifest.ancestor_commits,describe:manifest.describe,received,submodules:manifest.submodules.map(x=>({path:x.path,commit:x.commit,describe:x.describe})),clean:true,model_calls:0};
 fs.writeFileSync(receipt,JSON.stringify(result,null,2),{flag:'wx'});return result;
}
module.exports={importSource};
