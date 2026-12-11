'use strict';
const {Problem,prompt}=require('./domain.cjs');
const AI_URL='https://geminiproxy-3ogily3qta-uc.a.run.app';
const SHARE_URL='https://us-central1-myappproject-f71fd.cloudfunctions.net/createWOTSharedPlan';
const PROJECT='myappproject-f71fd';
async function limitedText(response,max=1500000){let text='',bytes=0;const decoder=new TextDecoder();for await(const chunk of response.body){bytes+=chunk.byteLength;if(bytes>max)throw new Problem(502,'upstream-large','The service response was too large. Try a shorter workout.');text+=decoder.decode(chunk,{stream:true});}return text+decoder.decode();}
async function generateAI(sourceText,token,operationID){
 const response=await fetch(AI_URL,{method:'POST',signal:AbortSignal.timeout(70000),headers:{'Content-Type':'application/json',Accept:'application/x-ndjson',Authorization:`Bearer ${token}`,'X-Liftally-Operation-ID':operationID},body:JSON.stringify({model:'gemini-2.5-flash',promptId:'admin_wot_text_import_v1',usageFeature:'other',messages:[{role:'user',content:prompt(sourceText)}],generationConfig:{temperature:0.1,topP:0.8,maxOutputTokens:8192}})});
 if(!response.ok)throw new Problem(502,'ai-unavailable','AI is unavailable. Your text has been kept; try again later.');
 const stream=await limitedText(response);let output='',finished=false;
 for(const line of stream.split(/\r?\n/)){if(!line.trim())continue;let value;try{value=JSON.parse(line);}catch{throw new Problem(502,'ai-incomplete','AI returned an incomplete response. Try again.');}
  if(value.warn||value.error)throw new Problem(502,'ai-incomplete','AI did not finish the draft. Your text has been kept.');
  for(const candidate of value.candidates||[]){if(candidate.finishReason){if(candidate.finishReason!=='STOP')throw new Problem(422,'ai-stopped','AI could not finish a supported draft. Try shorter, clearer workout text.');finished=true;}
   for(const part of candidate.content?.parts||[])if(!part.thought&&typeof part.text==='string')output+=part.text;}
 }
 if(!finished||!output.trim())throw new Problem(502,'ai-incomplete','AI returned no complete draft. Your text has been kept.');return output;
}
async function createShare(plan,token){
 const response=await fetch(SHARE_URL,{method:'POST',signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({data:plan})});
 const value=await response.json();
 if(!response.ok||value.error)throw new Problem(response.status===401?401:502,'share-rejected','The sharing service did not confirm this request. Your draft is safe.');
 const shareID=(value.result||value.data)?.shareID;
 if(!/^[A-Za-z0-9_-]{32}$/.test(shareID))throw new Problem(502,'share-uncertain','The sharing service did not return a valid link.');return shareID;
}
module.exports={generateAI,createShare,PROJECT};
