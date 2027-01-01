import * as ort from "onnxruntime-web/wasm";
import wasm from "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url";
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths={wasm:new URL(wasm,self.location.href).href};
const models=new Map();
async function predict(name,image){
 if(!models.has(name))models.set(name,ort.InferenceSession.create("/eyewear/"+name+".onnx",{executionProviders:["wasm"]}));
 const model=await models.get(name);
 return (await model.run({image})).prediction.data;
}
let queue=Promise.resolve();
self.onmessage=({data:{id,rgba,task}})=>{
 queue=queue.then(async()=>{
 const data=new Float32Array(3*65536);
 for(let c=0;c<3;c++)for(let i=0;i<65536;i++)data[c*65536+i]=(rgba[4*i+c]/255-[.485,.456,.406][c])/[.229,.224,.225][c];
 const image=new ort.Tensor("float32",data,[1,3,256,256]);
 const output=await predict(task,image);
 self.postMessage({id,output});
 }).catch(()=>{models.delete(task);self.postMessage({id,error:true})});
};
