'use strict';
const assert=require('assert/strict');
function selectMode(body){
 assert.equal(typeof body,'string','Actual PR body required');
 if(body.includes('AGENT_FIX_COMPLETE'))return{mode:'fix',approved_marker:'AGENT_REVIEW_VERDICT: FIX_APPROVED'};
 if(body.includes('AGENT_TEST_COMPLETE'))return{mode:'test',approved_marker:'AGENT_REVIEW_VERDICT: TEST_APPROVED'};
 return{mode:'stop',approved_marker:null};
}
module.exports={selectMode};
