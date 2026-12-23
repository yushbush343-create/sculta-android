// Project object and bone keys <-> the v1 animation document. Morph keys live in
// the project's scene GLB, not in these fields, so they are refused here.
import {createAnimationDocument} from './animation-document.mjs';

export function documentFromProject({animationTracks=[],rigs=[]}){
  return createAnimationDocument({
    animationTracks,
    // Project rigs store one pose: skins bind to the rest pose (inverse-world-rest).
    bones:rigs.flatMap(r=>r.bones.map(b=>({objectId:r.meshObjectId,boneId:b.id,parentId:b.parentId,
      bind:b.restTransform,rest:b.restTransform}))),
    boneTracks:rigs.flatMap(r=>r.tracks.map(t=>({...t,objectId:r.meshObjectId,boneId:t.objectId})))
  });
}

// Changes for updateProject. Never creates rigs or bones, so bind data cannot drift.
export function projectChangesFromDocument(project,doc){
  if(doc.morphTracks.length)throw Error('Morph tracks cannot be stored in project keys.');
  const key=(mesh,bone)=>JSON.stringify([mesh,bone]);
  const known=new Set(project.rigs.flatMap(r=>r.bones.map(b=>key(r.meshObjectId,b.id))));
  for(const t of doc.boneTracks)
    if(!known.has(key(t.objectId,t.boneId)))throw Error('The project rig has no bone '+t.boneId+'.');
  return {
    animationTracks:structuredClone(doc.animationTracks),
    rigs:project.rigs.map(r=>({...r,tracks:doc.boneTracks.filter(t=>t.objectId===r.meshObjectId)
      .map(({boneId,objectId,...t})=>structuredClone({objectId:boneId,...t}))}))
  };
}
