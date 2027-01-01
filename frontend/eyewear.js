import {surface} from "./surface";
import {eyewearMask} from "./passportEyewear.mjs";
let worker,seq=0;
const jobs=new Map();
function predict(task,rgba){
 if(!worker){
 worker=new Worker(new URL("./eyewear.worker.js",import.meta.url),{type:"module"});
 worker.onmessage=({data:{id,output,error}})=>jobs.get(id)?.(error?null:output);
 worker.onerror=()=>{worker.terminate();worker=null;for(const finish of jobs.values())finish(null)};
 }
 return new Promise((resolve,reject)=>{
 const id=++seq;
 const timer=setTimeout(()=>jobs.get(id)?.(null),45000);
 jobs.set(id,result=>{
 clearTimeout(timer);jobs.delete(id);
 if(result)resolve(result);else reject(Error("Eyewear analysis unavailable. Check the photo manually."));
 });
 worker.postMessage({task,rgba,id});
 });
}

export async function detectEyewear({photo,region}){
 const {x,y,side}=region;
 const c=surface(256,256),g=c.getContext("2d");
 g.drawImage(photo,x,y,side,side,0,0,256,256);
 const rgba=g.getImageData(0,0,256,256).data;
 const [score]=await predict("anyglasses",rgba);
 if(score<0)return null;
 const [shade]=await predict("sunglasses",rgba);
 return {rgba,region,photo,dark:shade>0};
}

function png(c){
 return new Promise((ok,fail)=>c.toBlob(blob=>blob?ok(blob):fail(Error("Could not encode the portrait."))));
}

export async function removeEyewear({photo,region,rgba,dark},signal){
 const {x,y,side,eyeLine,faceWidth}=region;
 const logits=await predict(dark?"full":"frames",rgba);
 const pixels=eyewearMask(logits,eyeLine,faceWidth,dark);
 signal.throwIfAborted();
 const small=surface(256,256);
 small.getContext("2d").putImageData(new ImageData(pixels,256,256),0,0);
 const mask=surface(side,side),face=surface(side,side);
 mask.getContext("2d").drawImage(small,0,0,side,side);
 face.getContext("2d").drawImage(photo,x,y,side,side,0,0,side,side);
 const form=new FormData();
 form.append("image",await png(face),"face.png");
 form.append("mask",await png(mask),"mask.png");
 const response=await fetch("/api/photo/remove",{method:"POST",body:form,signal});
 if(!response.ok)throw Error("The Framista inpainting service is unavailable or busy. Retry or upload a photo without glasses.");
 const result=await createImageBitmap(await response.blob());
 try{
 if(result.width!==side||result.height!==side)throw Error("Unexpected preview dimensions.");
 const edited=surface(photo.width,photo.height),ctx=edited.getContext("2d");
 ctx.drawImage(photo,0,0);
 ctx.drawImage(result,x,y);
 return edited;
 }finally{result.close()}
}
