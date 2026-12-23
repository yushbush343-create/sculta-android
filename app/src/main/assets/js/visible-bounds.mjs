import {Box3} from '../vendor/three/build/three.module.js';
import {isFabric} from './wardrobe.mjs';

export function visibleBounds(root){
  const result=new Box3(),box=new Box3();
  if(!root)return result;
  root.updateWorldMatrix(true,false);
  function visit(node){
    if(!node.visible||node.userData.componentOverlay&&!isFabric(node))return;
    node.updateWorldMatrix(false,false);
    if(node.geometry){
      const owner=node.boundingBox!==undefined?node:node.geometry;
      if(owner.boundingBox===null)owner.computeBoundingBox();
      if(owner.boundingBox&&!owner.boundingBox.isEmpty())
        result.union(box.copy(owner.boundingBox).applyMatrix4(node.matrixWorld));
    }
    for(const child of node.children)visit(child);
  }
  visit(root);
  return result;
}
