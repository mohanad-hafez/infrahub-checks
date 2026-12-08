'use strict';
const fs=require('fs'),path=require('path'),cp=require('child_process'),crypto=require('crypto'),assert=require('assert/strict');
function verify(source,manifest,receipt){
 assert(!fs.existsSync(receipt));const git=args=>cp.execFileSync('git',args,{cwd:source,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:4000000}).trim();
 assert.equal(git(['rev-parse','HEAD']),manifest.source_ref);assert.equal(git(['rev-parse','HEAD^{tree}']),manifest.source_tree);assert.equal(git(['rev-parse','--is-shallow-repository']),'false');assert.equal(git(['status','--porcelain']),'');
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(source,manifest.test_path))).digest('hex'),manifest.test_sha256);
 for(const sub of manifest.submodules){const actual=cp.execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(source,sub.path),encoding:'utf8'}).trim();assert.equal(actual,sub.commit);}
 const observed={source_ref:manifest.source_ref,source_tree:manifest.source_tree,test_sha256:manifest.test_sha256,submodules:manifest.submodules,full_history:true,clean:true,model_calls:0};fs.writeFileSync(receipt,JSON.stringify(observed,null,2),{flag:'wx'});return observed;
}
module.exports={verify};
