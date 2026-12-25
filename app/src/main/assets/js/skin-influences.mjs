// FBX can represent a second weight set with ordinary bone clusters.
// Validate and sum both sets together; do not normalize either set alone.
export function collectSkinInfluences(geometry,boneCount){
 const {position,skinIndex,skinWeight}=geometry.attributes;
 // GLTFLoader lowercases the second set (joints_1); authored geometry uses the glTF spelling.
 const JOINTS_1=geometry.attributes.JOINTS_1||geometry.attributes.joints_1,WEIGHTS_1=geometry.attributes.WEIGHTS_1||geometry.attributes.weights_1;
 const sets=[[skinIndex,skinWeight],[JOINTS_1,WEIGHTS_1]];
 if(!position||!Number.isInteger(boneCount)||boneCount<1||boneCount>256||
    sets.some(([j,w],index)=>(index===0||j||w)&&
      (!j||!w||j.itemSize!==4||w.itemSize!==4||j.count!==position.count||w.count!==position.count||j.normalized)))
  throw Error('Invalid skin attribute sets.');
 const groups=Array.from({length:boneCount},()=>({vertices:[],weights:[]}));
 const touched=new Set();
 for(let v=0;v<position.count;v++){
  let total=0;touched.clear();
  for(const [joints,weights] of sets){
   if(!joints)continue;
   for(let k=0;k<4;k++){
    const w=weights.getComponent(v,k),id=joints.getComponent(v,k);
    if(!Number.isFinite(w)||w<0||w>1||!Number.isInteger(id)||id<0||id>=boneCount)
     throw Error('Invalid skin joint or weight.');
    if(w===0)continue;
    if(touched.has(id))throw Error('A skin joint is repeated on the same vertex.');
    touched.add(id);total+=w;
    const list=groups[id];list.vertices.push(v);list.weights.push(w);
   }
  }
  if(Math.abs(total-1)>.001)throw Error('Skin weights must sum to one across both sets.');
 }
 return groups;
}
