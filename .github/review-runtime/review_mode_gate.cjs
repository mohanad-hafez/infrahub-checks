'use strict';
const assert=require('assert/strict'),crypto=require('crypto'),{selectMode}=require('./review_mode_selection.cjs');
const APPROVAL_AUTHORS=new Set(['infrahub-bug-pipeline[bot]','github-actions[bot]','claude[bot]']);
function inspect({pr,comments,expected}){
 assert.equal(expected.repository,'mohanad-hafez/infrahub-checks');assert(Number.isSafeInteger(expected.number)&&expected.number>0);assert.match(expected.head_sha,/^[0-9a-f]{40}$/);assert.equal(pr.number,expected.number);assert.equal(pr.head.sha,expected.head_sha);assert.equal(pr.base.sha,expected.base_sha);assert.equal(pr.base.ref,expected.base_branch);assert.equal(pr.head.repo.full_name,expected.repository);assert.equal(pr.base.repo.full_name,expected.repository);assert.equal(pr.state,'open');assert(pr.head.ref.startsWith('ai-bug-pipeline-'));assert.equal(pr.user.login,'github-actions[bot]','A real owned-pipeline bot PR is required');assert.equal(pr.draft,true);assert(Array.isArray(comments));
 const selected=selectMode(pr.body||'');if(selected.mode==='stop')return{proceed:false,reason:'No source completion marker'};const seen=new Set();for(const c of comments){assert(Number.isSafeInteger(c.id)&&!seen.has(c.id),'Invalid or duplicated comment identity');seen.add(c.id);assert.equal(typeof c.body,'string');if(APPROVAL_AUTHORS.has(c.user?.login)&&c.body.includes(selected.approved_marker))return{proceed:false,reason:'Current source review mode is already approved'};}
 return{proceed:true,mode:selected.mode,approved_marker:selected.approved_marker,pr_number:pr.number,head_sha:pr.head.sha,body_sha256:crypto.createHash('sha256').update(pr.body).digest('hex')};
}
async function fetchAndInspect({github,expected}){
 const [owner,repo]=expected.repository.split('/'),pr=(await github.rest.pulls.get({owner,repo,pull_number:expected.number})).data,comments=[];for(let page=1;page<=100;page++){const result=await github.rest.issues.listComments({owner,repo,issue_number:expected.number,page,per_page:100}),part=result.data;assert(Array.isArray(part)&&part.length<=100);comments.push(...part);if(part.length<100)return inspect({pr,comments,expected});}throw Error('Complete source PR comments unavailable');
}
module.exports={inspect,fetchAndInspect};
