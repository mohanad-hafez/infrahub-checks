'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {inspect}=require('./review_mode_gate.cjs');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const commentsFingerprint=comments=>hash(JSON.stringify(comments.map(x=>({author:x.user.login,body:x.body}))));
async function prepareReviewer({github,manifest,trial,arm,requestedPR,requestedHead,modeFile,receiptFile}){
 assert(['original','code'].includes(arm));assert.equal(manifest.repository,'mohanad-hafez/infrahub-checks');
 const row=manifest.rows.find(x=>x.trial===trial);assert(row,'No genuine source input has been frozen for this trial');assert.equal(row.arm,arm);assert.equal(String(row.pr_number),String(requestedPR));assert.equal(row.head_sha,requestedHead);assert.equal(row.genuine_generated_input_verified,true);assert.equal(row.source_manifest.source_ref,row.head_sha);assert.equal(row.source_manifest.repository,manifest.repository);
 assert(!fs.existsSync(modeFile),'Unexpected prior mode file');assert(!fs.existsSync(receiptFile),'Inspect an existing reviewer preparation');
 const [owner,repo]=manifest.repository.split('/'),{data:pr}=await github.rest.pulls.get({owner,repo,pull_number:row.pr_number}),comments=[];
 for(let page=1;;page++){assert(page<=100,'Complete comment history unavailable');const {data}=await github.rest.issues.listComments({owner,repo,issue_number:row.pr_number,page,per_page:100});assert(Array.isArray(data));comments.push(...data);if(data.length<100)break;}
 assert.equal(pr.head.ref,row.head_ref);assert.equal(hash(pr.body||''),row.body_sha256,'Frozen source PR body changed');assert.equal(commentsFingerprint(comments),row.comments_sha256,'Frozen source comments changed');
 const gate=inspect({pr,comments,expected:{repository:manifest.repository,number:row.pr_number,head_sha:row.head_sha,base_sha:row.base_sha,base_branch:row.base_branch}});assert.equal(gate.proceed,true,gate.reason);
 if(arm==='code')fs.writeFileSync(modeFile,JSON.stringify({mode:gate.mode}),{flag:'wx'});
 // Keep the original agent responsible for mode detection. Do not save the
 // gate's derived mode or approval marker in the original arm's receipt.
 const receipt={at:new Date().toISOString(),trial,arm,repository:manifest.repository,pr_number:row.pr_number,head_sha:row.head_sha,base_sha:row.base_sha,body_sha256:row.body_sha256,comments_sha256:row.comments_sha256,source_gate_passed:true,mode_file_written:arm==='code',scientific_verdict_supplied:false};
 fs.writeFileSync(receiptFile,JSON.stringify(receipt,null,2),{flag:'wx'});return{receipt,source_manifest:row.source_manifest};
}
module.exports={prepareReviewer,commentsFingerprint};
