'use strict';
// Read-only audit. Never invokes Firebase CLI, writes IAM, enables APIs, reads
// secret payloads, or creates Hosting/Functions versions. Credentials stay in memory.
const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const requireBackend=createRequire(path.join(root,'admin-wot-functions/package.json'));
const {GoogleAuth}=requireBackend('google-auth-library');
const project='myappproject-f71fd';
const runtime=`liftally-admin-wot-runtime@${project}.iam.gserviceaccount.com`;
const defaultRuntime=`${project}@appspot.gserviceaccount.com`;
const groups={
 hosting:['firebasehosting.sites.get','firebasehosting.sites.update','firebase.projects.get','resourcemanager.projects.get'],
 functionsCLI:['cloudfunctions.functions.list','cloudfunctions.functions.create','cloudfunctions.functions.get','cloudfunctions.functions.update','cloudfunctions.functions.delete','cloudfunctions.operations.get','cloudfunctions.functions.setIamPolicy'],
 functionSource:['cloudfunctions.functions.sourceCodeGet','cloudfunctions.functions.sourceCodeSet'],
 buildAndRun:['cloudbuild.builds.create','cloudbuild.builds.get','run.services.get','run.services.getIamPolicy','run.services.setIamPolicy','serviceusage.services.use'],
};
const report={schemaVersion:1,project,releaseID:'20261211-plan-week3-cloud',commit:process.env.GITHUB_SHA||null,runID:process.env.GITHUB_RUN_ID||null,environment:'production',checkedAt:new Date().toISOString(),credentialPresent:false,authenticated:false,checks:{},deploymentPerformed:false,cloudMutationsPerformed:false,secretPayloadsRead:false};
function emit(){
 console.log('LIFTALLY_DEPLOY_AUDIT_JSON='+JSON.stringify(report));
 if(process.env.GITHUB_STEP_SUMMARY){
  const rows=Object.entries(report.checks).map(([key,v])=>`| ${key} | ${v.passed?'Ready':'Missing / could not confirm'} | ${(v.missing||[]).join(', ')||v.error||'—'} |`).join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,`## Deployment account check — no deployment\n\nAccount: ${report.serviceAccountEmail||'not authenticated'}\n\n| Check | Result | Missing permissions |\n|---|---|---|\n${rows}\n\nNo IAM, Hosting, Functions, rules or secret payload was changed/read. The account may have broader permissions than these workflows target.\n`);
 }
}
(async()=>{
 const raw=process.env.FIREBASE_SERVICE_ACCOUNT;
 if(!raw){report.error='Deployment credential is not available to the production environment.';emit();process.exitCode=1;return;}
 report.credentialPresent=true;
 let credential;try{credential=JSON.parse(raw);}catch{report.error='Deployment credential is not valid JSON.';emit();process.exitCode=1;return;}
 delete process.env.FIREBASE_SERVICE_ACCOUNT;
 if(credential.type!=='service_account'||!credential.private_key||!/^[-a-zA-Z0-9._]+@[-a-zA-Z0-9.]+\.gserviceaccount\.com$/.test(credential.client_email||'')){
  report.error='Expected the service-account JSON used by the release workflows.';emit();process.exitCode=1;return;
 }
 let token;
 try{const auth=new GoogleAuth({credentials:credential,scopes:['https://www.googleapis.com/auth/cloud-platform','https://www.googleapis.com/auth/firebase']});token=await auth.getAccessToken();if(!token)throw Error();}
 catch{report.error='Google did not accept the deployment credential. Credential/token details withheld.';emit();process.exitCode=1;return;}
 report.authenticated=true;report.serviceAccountEmail=credential.client_email;report.serviceAccountEmailSHA256=createHash('sha256').update(credential.client_email).digest('hex');report.credentialProject=credential.project_id;
 async function request(host,resource,body){
  const result=await fetch('https://'+host+resource,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
  const data=await result.json().catch(()=>({}));return {status:result.status,data};
 }
 async function test(key,host,resource,permissions){
  try{const r=await request(host,resource,{permissions});const granted=r.data.permissions||[];const missing=permissions.filter(v=>!granted.includes(v));report.checks[key]={passed:r.status===200&&!missing.length,status:r.status,granted,missing,...(r.data.error?{error:r.data.error.status||'API request denied'}:{})};}
  catch{report.checks[key]={passed:false,error:'Read-only permission check unavailable'};}
 }
 const all=[...new Set(Object.values(groups).flat())];
 const p=await request('cloudresourcemanager.googleapis.com',`/v1/projects/${project}:testIamPermissions`,{permissions:all});
 for(const [key,permissions]of Object.entries(groups)){
  const granted=(p.data.permissions||[]).filter(v=>permissions.includes(v));const missing=permissions.filter(v=>!granted.includes(v));report.checks[key]={passed:p.status===200&&!missing.length,status:p.status,granted,missing,...(p.data.error?{error:p.data.error.status||'API request denied'}:{})};
 }
 await test('dedicatedRuntimeActAs','iam.googleapis.com',`/v1/projects/${project}/serviceAccounts/${runtime}:testIamPermissions`,['iam.serviceAccounts.actAs','iam.serviceAccounts.get']);
 // Firebase CLI 13.35.1 checks the legacy default identity before analysing code.
 // This is a permission query, not authorization to deploy or change that identity.
 await test('cliLegacyDefaultActAs','iam.googleapis.com',`/v1/projects/${project}/serviceAccounts/${defaultRuntime}:testIamPermissions`,['iam.serviceAccounts.actAs']);
 await test('adminSecretMetadata','secretmanager.googleapis.com',`/v1/projects/${project}/secrets/ADMIN_WOT_UIDS:testIamPermissions`,['secretmanager.secrets.get','secretmanager.versions.get','secretmanager.secrets.getIamPolicy','secretmanager.secrets.setIamPolicy']);
 try{const site=await request('firebasehosting.googleapis.com',`/v1beta1/projects/${project}/sites/${project}`);report.checks.hostingSiteRead={passed:site.status===200,status:site.status};}catch{report.checks.hostingSiteRead={passed:false,error:'Hosting site read unavailable'};}
 report.hostingPermissionsReady=['hosting','hostingSiteRead'].every(k=>report.checks[k]?.passed);
 report.adminBackendPermissionsReady=['functionsCLI','functionSource','buildAndRun','dedicatedRuntimeActAs','cliLegacyDefaultActAs','adminSecretMetadata'].every(k=>report.checks[k]?.passed);
 report.permissionsReady=report.hostingPermissionsReady&&report.adminBackendPermissionsReady;
 emit();if(!report.permissionsReady)process.exitCode=1;
})().catch(()=>{report.error='Read-only check did not complete. Credential and token details withheld.';emit();process.exitCode=1;});
