import {predictPositions} from '../app/src/main/assets/js/multires.mjs';

// Reference evaluator for a refined copy. Reuse the exact position stencil
// rather than projecting to a nearby triangle on a different limb. Keep a
// dense scalar field per joint until the final level, then pack only once.
export function refineCharacterWeights(state,indices,weights,boneCount,{slots=4}={}){
  const base=state?.levels?.[0]?.geometry.attributes.position.count;
  if(!state?.characterRest||!base||state.active<1||state.active>2||
     !(indices instanceof Uint16Array)||!(weights instanceof Float32Array)||
     indices.length!==base*4||weights.length!==indices.length||
     !Number.isInteger(boneCount)||boneCount<1||boneCount>32||![4,8].includes(slots))
    throw Error('Invalid character skin data for subdivision.');
  for(let i=0;i<weights.length;i+=4){
    let sum=0;
    for(let k=0;k<4;k++){
      const w=weights[i+k];
      if(!Number.isFinite(w)||w<0||w>1||w>0&&indices[i+k]>=boneCount)
        throw Error('Invalid character skin influence.');
      sum+=w;
    }
    if(Math.abs(sum-1)>.001)throw Error('Invalid character skin normalization.');
  }
  const count=state.levels[state.active].geometry.attributes.position.count;
  const result={joints:new Uint16Array(slots*count),weights:new Float32Array(slots*count)};
  const seed=new Float32Array(base*3);
  for(let joint=0;joint<boneCount;joint++){
    seed.fill(0);
    for(let i=0;i<weights.length;i++)if(indices[i]===joint)seed[3*(i>>2)]+=weights[i];
    let field=seed;
    for(let i=1;i<=state.active;i++){
      const {pairs,smooth}=state.levels[i];
      field=predictPositions(field,pairs,smooth);
    }
    for(let i=0;i<count;i++){
      const w=field[3*i], start=slots*i;
      // Joints arrive in ascending order, so exact ties keep the lower ID.
      if(w<=result.weights[start+slots-1])continue;
      let k=slots-1;
      while(k>0&&w>result.weights[start+k-1]){
        result.weights[start+k]=result.weights[start+k-1];
        result.joints[start+k]=result.joints[start+k-1];k--;
      }
      result.weights[start+k]=w;result.joints[start+k]=joint;
    }
  }
  for(let i=0;i<result.weights.length;i+=slots){
    let sum=0;
    for(let k=0;k<slots;k++)sum+=result.weights[i+k];
    if(!(sum>0))throw Error('Refined vertex has no skin weights.');
    for(let k=0;k<slots;k++)result.weights[i+k]/=sum;
  }
  return result;
}
