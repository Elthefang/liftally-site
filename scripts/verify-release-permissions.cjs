'use strict';
// Only Google authentication, GET metadata and testIamPermissions calls. No write,
// upload, secret payload, build, CLI deploy, or application-level acceptance test.
const fs=require('node:fs');const path=require('node:path');const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');const requireBackend=createRequire(path.join(root,'admin-wot-functions/package.json'));
const {GoogleAuth}=requireBackend('google-auth-library');
const plan=JSON.parse(fs.readFileSync(path.join(root,'releases/20261212-publisher-permissions/permission-plan.json')));
const project=plan.project;
const report={schemaVersion:2,project,releaseID:plan.releaseID,permissionPhase:plan.publicationPhase,commit:process.env.GITHUB_SHA||null,runID:process.env.GITHUB_RUN_ID||null,checkedAt:new Date().toISOString(),credentialPresent:false,authenticated:false,checks:{},deploymentPerformed:false,cloudMutationsPerformed:false,secretPayloadsRead:false,deferredUntilFirstApprovedDeployment:plan.afterFirstSeparatelyApprovedDeployment};
function emit(){
 if(process.env.RUNNER_TEMP)fs.writeFileSync(path.join(process.env.RUNNER_TEMP,'liftally-publisher-audit.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
 console.log('LIFTALLY_AUDIT_FIELD credentialPresent='+report.credentialPresent);
 console.log('LIFTALLY_AUDIT_FIELD authenticated='+report.authenticated);
 if(report.serviceAccountEmail)console.log('LIFTALLY_AUDIT_FIELD serviceAccountEmail='+report.serviceAccountEmail);
 for(const [name,c]of Object.entries(report.checks))console.log('LIFTALLY_AUDIT_CHECK '+name+'='+Boolean(c.passed)+' status='+(c.status??'unavailable')+' missing='+(c.missing||[]).join(',')+' unexpected='+(c.unexpected||[]).join(','));
 console.log('LIFTALLY_AUDIT_FIELD approvedPermissionPhasePassed='+Boolean(report.approvedPermissionPhasePassed));
 console.log('LIFTALLY_AUDIT_FIELD deploymentPerformed=false');
 if(report.error)console.log('LIFTALLY_AUDIT_ERROR '+report.error);
 if(process.env.GITHUB_STEP_SUMMARY){const rows=Object.entries(report.checks).map(([k,c])=>`| ${k} | ${c.passed?'Passed':'Not confirmed'} | ${(c.missing||[]).concat(c.unexpected||[]).join(', ')||c.error||'—'} |`).join('\n');fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,`## Approved publisher permission phase — read only\n\nAccount: ${report.serviceAccountEmail||'not authenticated'}\n\n| Check | Result | Missing / unexpected |\n|---|---|---|\n${rows}\n\nScope: Hosting permissions and private first creation of adminWOT. Public transport and resource-scoped future updates remain deferred until a separately approved deployment. No code uploaded, built or deployed; no secret payload read.\n`);}
}
(async()=>{
 const raw=process.env.FIREBASE_SERVICE_ACCOUNT;if(!raw){report.error='Production deployment credential unavailable.';emit();process.exitCode=1;return;}report.credentialPresent=true;
 let credential;try{credential=JSON.parse(raw);}catch{report.error='Credential JSON is invalid; contents withheld.';emit();process.exitCode=1;return;}delete process.env.FIREBASE_SERVICE_ACCOUNT;
 if(credential.type!=='service_account'||credential.client_email!==plan.publisher||credential.project_id!==project){report.error='Credential does not match the approved publisher/project.';emit();process.exitCode=1;return;}
 let token;try{token=await new GoogleAuth({credentials:credential,scopes:['https://www.googleapis.com/auth/cloud-platform','https://www.googleapis.com/auth/firebase']}).getAccessToken();if(!token)throw Error();}catch{report.error='Google authentication failed; credential details withheld.';emit();process.exitCode=1;return;}
 report.authenticated=true;report.serviceAccountEmail=credential.client_email;
 async function api(host,resource,body){const res=await fetch('https://'+host+resource,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});return {status:res.status,data:await res.json().catch(()=>({}))};}
 async function permissions(name,host,resource,allowed,denied=[],getQuery=false){try{const all=[...new Set([...allowed,...denied])];const r=await api(host,resource+(getQuery?'?'+all.map(v=>'permissions='+encodeURIComponent(v)).join('&'):''),getQuery?undefined:{permissions:all});const granted=r.data.permissions||[];const missing=allowed.filter(v=>!granted.includes(v)),unexpected=denied.filter(v=>granted.includes(v));report.checks[name]={passed:r.status===200&&!missing.length&&!unexpected.length,status:r.status,granted,missing,unexpected};}catch{report.checks[name]={passed:false,error:'Read-only query unavailable'};}}
 const denied=['cloudfunctions.functions.update','cloudfunctions.functions.delete','cloudfunctions.functions.setIamPolicy','cloudfunctions.functions.sourceCodeGet','cloudbuild.builds.create','run.services.create','run.services.update','run.services.delete','run.services.setIamPolicy','resourcemanager.projects.setIamPolicy','datastore.entities.get','datastore.entities.update','datastore.entities.delete','firebaseauth.users.update','iam.serviceAccounts.actAs'];
 await permissions('projectApprovedOnly','cloudresourcemanager.googleapis.com',`/v1/projects/${project}:testIamPermissions`,plan.customRoles.websiteReleaseCreator,denied);
 for(const [name,email]of [['dedicatedRuntime',plan.runtime],['dedicatedBuild',plan.buildAccount]])await permissions(name,'iam.googleapis.com',`/v1/projects/${project}/serviceAccounts/${email}:testIamPermissions`,plan.customRoles.websiteReleaseActAs);
 const existing=['myappproject-f71fd@appspot.gserviceaccount.com','249334657422-compute@developer.gserviceaccount.com','community-functions-production@myappproject-f71fd.iam.gserviceaccount.com','community-removal-production@myappproject-f71fd.iam.gserviceaccount.com','account-deletion-production@myappproject-f71fd.iam.gserviceaccount.com'];
 for(let i=0;i<existing.length;i++)await permissions('existingAppIdentityDenied'+(i+1),'iam.googleapis.com',`/v1/projects/${project}/serviceAccounts/${existing[i]}:testIamPermissions`,[],['iam.serviceAccounts.actAs']);
 await permissions('adminSecretMetadataOnly','secretmanager.googleapis.com',`/v1/projects/${project}/secrets/${plan.secret}:testIamPermissions`,plan.customRoles.websiteReleaseSecretMetadata,['secretmanager.versions.access','secretmanager.secrets.setIamPolicy','secretmanager.versions.add']);
 await permissions('sourceBucketScoped','storage.googleapis.com',`/storage/v1/b/${plan.sourceBucket}/iam/testPermissions`,plan.customRoles.websiteReleaseSourceUpload,['storage.objects.delete','storage.buckets.delete','storage.buckets.setIamPolicy'],true);
 await permissions('artifactRepositoryReadOnly','artifactregistry.googleapis.com','/v1/'+plan.artifactRepository+':testIamPermissions',plan.customRoles.websiteReleaseArtifactRead,['artifactregistry.repositories.uploadArtifacts','artifactregistry.repositories.delete','artifactregistry.repositories.setIamPolicy']);
 for(const [name,host,resource,expected]of [
  ['hostingSiteRead','firebasehosting.googleapis.com',`/v1beta1/projects/${project}/sites/${project}`,200],
  ['adminFunctionAbsent','cloudfunctions.googleapis.com',`/v2/projects/${project}/locations/${plan.region}/functions/${plan.functionID}`,404],
  ['sourceBucketPrivate','storage.googleapis.com','/storage/v1/b/'+plan.sourceBucket,200],
  ['artifactRepositoryRead','artifactregistry.googleapis.com','/v1/'+plan.artifactRepository,200],
  ['secretVersionMetadata','secretmanager.googleapis.com',`/v1/projects/${project}/secrets/${plan.secret}/versions/${plan.secretVersion}`,200]
 ]){try{const r=await api(host,resource);let passed=r.status===expected;if(name==='sourceBucketPrivate')passed&&=r.data.iamConfiguration?.uniformBucketLevelAccess?.enabled===true&&r.data.iamConfiguration?.publicAccessPrevention==='enforced';if(name==='artifactRepositoryRead')passed&&=r.data.format==='DOCKER';if(name==='secretVersionMetadata')passed&&=r.data.state==='ENABLED';report.checks[name]={passed,status:r.status};}catch{report.checks[name]={passed:false,error:'Read-only metadata query unavailable'};}}
 for(const service of ['cloudfunctions.googleapis.com','cloudbuild.googleapis.com','run.googleapis.com','artifactregistry.googleapis.com']){try{const r=await api('serviceusage.googleapis.com',`/v1/projects/${plan.projectNumber}/services/${service}`);report.checks['apiEnabled:'+service]={passed:r.status===200&&r.data.state==='ENABLED',status:r.status};}catch{report.checks['apiEnabled:'+service]={passed:false,error:'API status unavailable'};}}
 report.hostingPermissionsReady=report.checks.projectApprovedOnly.passed&&report.checks.hostingSiteRead.passed;
 report.approvedPermissionPhasePassed=Object.values(report.checks).every(x=>x.passed);
 report.publicAPIAlreadyAvailable=false;report.ongoingUpdatePermissionsConfigured=false;
 emit();if(!report.approvedPermissionPhasePassed)process.exitCode=1;
})().catch(()=>{report.error='Read-only audit could not complete; credential/token contents withheld.';emit();process.exitCode=1;});
