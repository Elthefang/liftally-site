// Package exactly the reviewed website snapshot. Never copy the repository root,
// backend, local settings, drafts, tests or release notes into Hosting.
import {readFile,mkdir,rm,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname,join,sep} from 'node:path';
const root=resolve(new URL('..',import.meta.url).pathname);
const manifest=JSON.parse(await readFile(join(root,'releases/20261211-plan-week3-cloud/release-manifest.json'),'utf8'));
if(manifest.releaseID!=='20261211-plan-week3-cloud'||manifest.hostingProject!=='myappproject-f71fd')throw Error('Unexpected release manifest.');
const checked=[];
for(const file of manifest.files){
 const source=resolve(root,file.path);
 if(!source.startsWith(root+sep)||file.path.split('/').some(x=>['functions','admin-wot-functions','scripts','node_modules','.git'].includes(x)))throw Error('Unsafe Hosting file: '+file.path);
 const bytes=await readFile(source);
 if(createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('Reviewed file changed; update the release manifest before packaging: '+file.path);
 checked.push({source,path:file.path});
}
const output=join(root,'dist/production');await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});
for(const file of checked){const destination=resolve(output,file.path);if(!destination.startsWith(output+sep))throw Error('Unsafe output path.');await mkdir(dirname(destination),{recursive:true});await copyFile(file.source,destination);}
console.log(`Prepared ${checked.length} pinned website files. No deployment performed.`);
