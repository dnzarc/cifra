const fs=require('node:fs'),path=require('node:path');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve("target/browsers");
const {chromium}=require('../target/browser-test/node_modules/playwright');
(async()=>{
 const b=await chromium.launch({channel:'chromium'});
 try{
 const p=await b.newPage();
 const data=fs.readFileSync('crates/app/icons/mark.svg','base64');
 const sizes=[16,24,32,48,64,128,256,1024];
 const icons=await p.evaluate(async({data,sizes})=>{
 const img=new Image();img.src='data:image/svg+xml;base64,'+data;await img.decode();
 return sizes.map(n=>{const c=document.createElement('canvas');c.width=c.height=n;
 const g=c.getContext('2d');g.imageSmoothingQuality='high';g.drawImage(img,0,0,n,n);return c.toDataURL().split(',')[1]});
 },{data,sizes});
 const files=icons.map(x=>Buffer.from(x,'base64'));
 fs.writeFileSync('crates/app/icons/icon.png',files.pop());
 fs.writeFileSync('crates/app/ui/mark.png',files[5]);
 const header=Buffer.alloc(6+16*files.length);header.writeUInt16LE(1,2);header.writeUInt16LE(files.length,4);
 let off=header.length;
 files.forEach((file,i)=>{let j=6+16*i;header[j]=header[j+1]=sizes[i]%256;header.writeUInt16LE(1,j+4);header.writeUInt16LE(32,j+6);header.writeUInt32LE(file.length,j+8);header.writeUInt32LE(off,j+12);off+=file.length;});
 fs.writeFileSync('crates/app/icons/icon.ico',Buffer.concat([header,...files]));
 const m=JSON.parse(fs.readFileSync('extension/manifest.json'));m.icons={};
 for (const n of [16,32,48,128]){const name='icon'+n+'.png';fs.writeFileSync('extension/'+name,files[sizes.indexOf(n)]);m.icons[n]=name;}
 m.action.default_icon=m.icons;
 fs.writeFileSync('extension/manifest.json',JSON.stringify(m,null,2)+'\n');
 } finally {await b.close();}
})();
