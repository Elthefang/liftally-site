// Offline publication boundary check. Does not build, deploy or call cloud APIs.
import {readFile,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,sep} from 'node:path';
import {createRequire} from 'node:module';
const root=resolve(new URL('..',import.meta.url).pathname);
const releaseID='20261211-plan-week3-cloud';
const load=async name=>JSON.parse(await readFile(join(root,name),'utf8'));
const requireCondition=(value,message)=>{if(!value)throw Error(message);};
const hosting=await load('firebase.production.json');
requireCondition(Object.keys(hosting).join()==='hosting','Hosting configuration must not include backend/rules targets.');
requireCondition(hosting.hosting.site==='myappproject-f71fd'&&hosting.hosting.public==='dist/production','Unexpected Hosting site or public directory.');
requireCondition(JSON.stringify(hosting.hosting.rewrites)===JSON.stringify([{source:'/api/admin-wot/**',function:{functionId:'adminWOT',region:'us-central1'}},{source:'/wot/**',destination:'/wot/index.html'}]),'Approved API/WOT route map changed.');
const manifest=await load(`releases/${releaseID}/release-manifest.json`);
const baseline=await load(`releases/${releaseID}/live-baseline.json`);
requireCondition(manifest.releaseID===releaseID&&manifest.hostingProject==='myappproject-f71fd'&&manifest.files.length===189,'Unexpected reviewed website snapshot.');
const paths=new Set();
for(const file of manifest.files){
 requireCondition(!paths.has(file.path),'Duplicate Hosting path.');paths.add(file.path);
 const source=resolve(root,file.path);
 requireCondition(source.startsWith(root+sep)&&!file.path.split('/').some(v=>['functions','admin-wot-functions','scripts','node_modules','.git'].includes(v)||v.startsWith('.env')),'Private/backend file cannot enter Hosting.');
 requireCondition(!(await lstat(source)).isSymbolicLink(),'Symlinks are not allowed in reviewed Hosting files.');
 requireCondition(createHash('sha256').update(await readFile(source)).digest('hex')===file.sha256,'Reviewed website file changed: '+file.path);
}
for(const file of baseline.files.filter(v=>v.sha256))requireCondition(paths.has(file.path),'Existing live asset omitted: '+file.path);
const aasa='.well-known/apple-app-site-association';
requireCondition(manifest.files.find(v=>v.path===aasa)?.sha256===baseline.files.find(v=>v.path===aasa)?.sha256,'Existing App universal-link association changed.');
const backend=await load('firebase.admin-wot.json');
requireCondition(Object.keys(backend).join()==='functions'&&backend.functions?.length===1,'Admin configuration must contain only one codebase.');
const codebase=backend.functions[0];
requireCondition(codebase.source==='admin-wot-functions'&&codebase.codebase==='admin-wot'&&codebase.runtime==='nodejs22','Unexpected backend source/codebase/runtime.');
const admin=await load(`releases/${releaseID}/admin-manifest.json`);
requireCondition(admin.releaseID===releaseID&&admin.functionID==='adminWOT','Unexpected reviewed admin backend.');
for(const file of admin.files){
 const source=resolve(root,file.path);
 requireCondition(source.startsWith(join(root,'admin-wot-functions')+sep),'Existing App backend cannot enter the admin codebase.');
 requireCondition(createHash('sha256').update(await readFile(source)).digest('hex')===file.sha256,'Reviewed admin file changed: '+file.path);
}
const index=await readFile(join(root,'admin-wot-functions/index.cjs'),'utf8');
requireCondition(JSON.stringify([...index.matchAll(/\bexports\.([A-Za-z0-9_]+)\s*=/g)].map(x=>x[1]))==='["adminWOT"]','The isolated codebase may export only adminWOT.');
for(const [file,only,config]of [['deploy-production.yml','hosting','firebase.production.json'],['deploy-admin-wot.yml',null,null]]){
 const workflow=await readFile(join(root,'.github/workflows',file),'utf8');
 requireCondition(workflow.includes('workflow_dispatch:')&&!/^\s+(push|pull_request|schedule):/m.test(workflow),'Production deployment must remain manual-only.');
 if(only)requireCondition(workflow.includes('--only '+only+'\n')&&workflow.includes('--config '+config+'\n')&&workflow.includes('--project myappproject-f71fd\n'),'Unexpected production deployment target.');
 else requireCondition(workflow.includes('node scripts/publish-admin-wot.cjs --confirm-release='+releaseID)&&!workflow.includes('firebase-tools@13.35.1 deploy'),'Unexpected admin publication method.');
 requireCondition(!workflow.includes('--force'),'Force deployment is not allowed.');
}
const {buildArgs}=createRequire(import.meta.url)('./publish-admin-wot.cjs');
const args=buildArgs();
requireCondition(args.slice(0,3).join(' ')==='functions deploy adminWOT','Only adminWOT may be created.');
for(const required of ['--gen2','--project=myappproject-f71fd','--region=us-central1','--no-allow-unauthenticated','--service-account=liftally-admin-wot-runtime@myappproject-f71fd.iam.gserviceaccount.com','--build-service-account=projects/myappproject-f71fd/serviceAccounts/liftally-admin-wot-build@myappproject-f71fd.iam.gserviceaccount.com','--stage-bucket=liftally-admin-wot-source-249334657422','--docker-repository=projects/myappproject-f71fd/locations/us-central1/repositories/liftally-admin-wot','--set-secrets=ADMIN_WOT_UIDS=ADMIN_WOT_UIDS:1'])requireCondition(args.includes(required),'Admin create boundary changed: '+required);
requireCondition(args.includes('--source='+join(root,'dist/admin-wot-release-'+releaseID,'admin-wot-functions')),'Backend source must be the pinned package.');
console.log('Publication boundary verified: 189 website files, retained WOT/AASA, private first creation of adminWOT only; no deployment performed.');
