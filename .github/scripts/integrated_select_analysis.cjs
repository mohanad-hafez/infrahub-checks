'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const allowedAuthors=new Set(['infrahub-bug-pipeline[bot]','github-actions[bot]','claude[bot]']);
function selectAnalysis(comments){
 if(!Array.isArray(comments))throw Error('Complete comment list required');
 const seen=new Set(),eligible=[];
 for(const c of comments){
  if(!Number.isSafeInteger(c.id)||seen.has(c.id))throw Error('Invalid or repeated comment identity');seen.add(c.id);
  if(!allowedAuthors.has(c.user?.login)||typeof c.body!=='string'||!c.body.includes('AGENT_ANALYSIS_COMPLETE'))continue;
  const time=Date.parse(c.created_at);if(!Number.isFinite(time))throw Error('Eligible comment has invalid creation time');eligible.push({comment:c,time});
 }
 if(!eligible.length)throw Error('No permitted analyst comment');
 eligible.sort((a,b)=>b.time-a.time);
 if(eligible.length>1&&eligible[0].time===eligible[1].time)throw Error('Latest eligible creation times tie; source has no tie rule');
 return eligible[0].comment;
}
async function collectComments(fetchPage){
 const comments=[];
 for(let page=1;page<=10000;page++){
  const rows=await fetchPage(page,100);if(!Array.isArray(rows)||rows.length>100)throw Error('Invalid API page');comments.push(...rows);
  if(rows.length<100)return comments;
 }
 throw Error('Comment collection safety bound reached; complete response unavailable');
}
function materialize(comments,folder){
 const selected=selectAnalysis(comments);fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(folder+'/selected-analysis.txt',selected.body);
 const receipt={comment_id:selected.id,author:selected.user.login,created_at:selected.created_at,body_sha256:crypto.createHash('sha256').update(selected.body).digest('hex'),body_bytes:Buffer.byteLength(selected.body),complete_comment_count:comments.length};
 fs.writeFileSync(folder+'/selected-analysis.json',JSON.stringify(receipt,null,2)+'\n');return receipt;
}
module.exports={selectAnalysis,collectComments,materialize};
if(require.main===module){const [input,folder]=process.argv.slice(2);if(!input||!folder)throw Error('Captured input and output folder required');const data=JSON.parse(fs.readFileSync(input));console.log(JSON.stringify(materialize(data.comments,folder)));}
