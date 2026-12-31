import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, copyFileSync, readdirSync, mkdirSync } from 'node:fs';
import { resolve, join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

const { version } = JSON.parse(readFileSync('package.json','utf8'));
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json','utf8'));
if (config.version !== version) throw Error('请同步桌面版和网页版版本号');
const nsis = resolve(process.env.CARGO_TARGET_DIR || 'src-tauri/target', 'release/bundle/nsis');
const dir = resolve('output', 'v'+version);
mkdirSync(dir,{recursive:true});
const installer = 'resume-'+version+'-x64-setup.exe';
const source = join(nsis,config.productName+'_'+version+'_x64-setup.exe');
const signature=readFileSync(source+'.sig','utf8').trim();
if(!signature)throw Error('缺少更新签名');
copyFileSync(source,join(dir,installer));
copyFileSync(source+'.sig',join(dir,installer+'.sig'));
const files={};
function visit(path){
  for(const entry of readdirSync(path,{withFileTypes:true})){
    const file=join(path,entry.name);
    if(entry.isDirectory()) visit(file);
    else if(entry.isFile()){
      const key=relative('dist',file).split(sep).join('/');
      if(/\.(key|pfx|lnk|zip|json|map)$/i.test(key)) throw Error('意外的构建产物 '+key);
      files[key]=readFileSync(file);
    }
  }
}
visit('dist');
if(!files['index.html']||!files['sw.js'])throw Error('网页版构建不完整');
const website='resume-'+version+'.zip';
writeFileSync(join(dir,website),zipSync(files,{level:6}));
const manifest={
  version,notes: process.env.RELEASE_NOTES || '请在应用内查看本次更新说明。',
  pub_date:new Date().toISOString(),
  platforms:{'windows-x86_64':{url:'https://github.com/Rayekry777/resume/releases/download/v'+version+'/'+installer,signature}},
};
writeFileSync(join(dir,'latest.json'),JSON.stringify(manifest,null,2)+'\n');
const sums=[installer,installer+'.sig',website,'latest.json'].map(name=>
  createHash('sha256').update(readFileSync(join(dir,name))).digest('hex')+'  '+name);
writeFileSync(join(dir,'SHA256SUMS.txt'),sums.join('\n')+'\n');
console.log('交付目录',dir,'静态资源',Object.keys(files).length);
