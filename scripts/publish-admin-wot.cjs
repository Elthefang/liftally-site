'use strict';
// FUTURE manual publication only. The account-config task never executes this.
const fs=require('node:fs');const path=require('node:path');const {execFileSync}=require('node:child_process');const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const plan=JSON.parse(fs.readFileSync(path.join(root,'releases/20261212-publisher-permissions/permission-plan.json')));
function buildArgs(){
 const source=path.join(root,'dist/admin-wot-release-'+plan.releaseID,'admin-wot-functions');
 return ['functions','deploy','adminWOT','--gen2','--project='+plan.project,'--region=us-central1','--runtime=nodejs22','--entry-point=adminWOT','--trigger-http','--no-allow-unauthenticated','--service-account='+plan.runtime,'--build-service-account=projects/'+plan.project+'/serviceAccounts/'+plan.buildAccount,'--stage-bucket='+plan.sourceBucket,'--docker-repository='+plan.artifactRepository,'--source='+source,'--ignore-file='+path.join(source,'.firebaseignore'),'--timeout=120s','--memory=256Mi','--min-instances=0','--max-instances=2','--concurrency=10','--set-env-vars=ADMIN_WOT_ENABLED=true','--set-secrets=ADMIN_WOT_UIDS=ADMIN_WOT_UIDS:1','--update-labels=firebase-functions-codebase=admin-wot','--quiet'];
}
module.exports={buildArgs};
if(require.main===module)(async()=>{
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_EVENT_NAME!=='workflow_dispatch'||process.argv[2]!=='--confirm-release='+plan.releaseID)throw Error('A separately approved manual release context is required.');
 execFileSync(process.execPath,['scripts/verify-release-scope.mjs'],{cwd:root,stdio:'inherit'});
 execFileSync(process.execPath,['scripts/prepare-admin-wot-release.mjs','--check-env','--package'],{cwd:root,stdio:'inherit'});
 const credentialPath=process.env.GOOGLE_APPLICATION_CREDENTIALS;if(!credentialPath)throw Error('Approved publisher credential is required.');
 const credential=JSON.parse(fs.readFileSync(credentialPath));if(credential.client_email!==plan.publisher||credential.project_id!==plan.project)throw Error('Wrong publication identity.');
 const {GoogleAuth}=createRequire(path.join(root,'admin-wot-functions/package.json'))('google-auth-library');
 const token=await new GoogleAuth({credentials:credential,scopes:['https://www.googleapis.com/auth/cloud-platform']}).getAccessToken();
 const existing=await fetch(`https://cloudfunctions.googleapis.com/v2/projects/${plan.project}/locations/${plan.region}/functions/${plan.functionID}`,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});
 if(existing.status===200)throw Error('adminWOT already exists. Stop: resource-scoped update approval is required.');
 if(existing.status!==404)throw Error('Could not confirm a private first creation is safe.');
 // No project-wide update/delete, App identity or Run IAM permission is used.
 execFileSync('gcloud',buildArgs(),{cwd:root,stdio:'inherit'});
 console.log('Created adminWOT with private transport. Do not publish Hosting until the new resource access and real behavior are separately accepted.');
})().catch(()=>{console.error('Manual admin publication stopped or failed; credential details withheld.');process.exitCode=1;});
