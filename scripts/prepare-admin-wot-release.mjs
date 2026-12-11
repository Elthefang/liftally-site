// Offline release/configuration checks only. This script never deploys or calls Firebase.
import {readFile,writeFile,mkdir,rm,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname,join,sep} from 'node:path';
const root=resolve(new URL('..',import.meta.url).pathname);
const release='20261211-plan-week2-admin';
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
 const envPath=join(root,'admin-wot-functions/.env.myappproject-f71fd');
 const env=await readFile(envPath,'utf8');
 const match=/^ADMIN_WOT_UIDS=([A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*)$/m.exec(env);
 if(!match||match[1].split(',').some(uid=>uid.length<10||uid.length>128))throw Error('A valid private administrator UID allow-list is required.');
 // Do not print UID values, tokens, or the environment file.
 console.log('Private administrator configuration present; values withheld.');
}
if(process.argv.includes('--package')){
 const output=join(root,'dist/admin-wot-release-'+release);
 await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});
 for(const file of checked){const destination=join(output,'admin-wot-functions',file.relative);await mkdir(dirname(destination),{recursive:true});await copyFile(file.path,destination);}
 await copyFile(join(root,'firebase.admin-wot.json'),join(output,'firebase.admin-wot.json'));
 await writeFile(join(output,'admin-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
}
console.log(`Prepared ${checked.length} pinned admin source/configuration files. No cloud changes or deployment performed.`);
