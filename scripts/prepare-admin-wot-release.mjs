// Offline release/configuration checks only. This script never deploys or calls Firebase.
import {readFile,writeFile,mkdir,rm,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname,join,sep} from 'node:path';
const root=resolve(new URL('..',import.meta.url).pathname);
const release='20261211-plan-week3-cloud';
const manifest=JSON.parse(await readFile(join(root,`releases/${release}/admin-manifest.json`),'utf8'));
if(manifest.releaseID!==release||manifest.functionID!=='adminWOT'||manifest.codebase!=='admin-wot')throw Error('Unexpected admin release.');
const checked=[];
for(const entry of manifest.files){
 const path=resolve(root,entry.path);
 if(!path.startsWith(join(root,'admin-wot-functions')+sep)||entry.path.split('/').some(part=>part==='node_modules'||part==='tests'||part.startsWith('.env')&&part!=='.env.example'))throw Error('Unsafe admin release path.');
 const bytes=await readFile(path);
 if(createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('Admin release changed: '+entry.path);
 checked.push({path,relative:entry.path.slice('admin-wot-functions/'.length)});
}
const config=JSON.parse(await readFile(join(root,'firebase.admin-wot.json'),'utf8'));
if(Object.keys(config).join()!=='functions'||config.functions?.length!==1||config.functions[0].source!=='admin-wot-functions'||config.functions[0].codebase!=='admin-wot')throw Error('Admin config must target only the isolated codebase.');
if(process.argv.includes('--check-env')){
 // Firebase resolves this secret at deployment; never copy its value into CI/Hosting.
 const source=await readFile(join(root,'admin-wot-functions/index.cjs'),'utf8');
 if(!source.includes("defineSecret('ADMIN_WOT_UIDS')")||!source.includes('secrets:[administratorUIDs]'))throw Error('The cloud administrator secret must be bound only to adminWOT.');
 const env=await readFile(join(root,'admin-wot-functions/.env.myappproject-f71fd'),'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
 if(/^ADMIN_WOT_UIDS=/m.test(env))throw Error('Remove the UID allow-list from dotenv; it is supplied by Secret Manager.');
 console.log('Cloud secret binding present; secret value is never read by this offline check.');
}
if(process.argv.includes('--package')){
 const output=join(root,'dist/admin-wot-release-'+release);
 await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});
 for(const file of checked){const destination=join(output,'admin-wot-functions',file.relative);await mkdir(dirname(destination),{recursive:true});await copyFile(file.path,destination);}
 await copyFile(join(root,'firebase.admin-wot.json'),join(output,'firebase.admin-wot.json'));
 await writeFile(join(output,'admin-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
}
console.log(`Prepared ${checked.length} pinned admin source/configuration files. No cloud changes or deployment performed.`);
