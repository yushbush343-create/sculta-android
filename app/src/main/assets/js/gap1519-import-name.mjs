import {safeFilename} from './core.mjs';

// Imported CAD references must remain immutable: names form part of script paths.
export function uniqueAssetName(name, existing) {
  if (typeof name !== 'string' || safeFilename(name) !== name ||
      !/^[\w.-]+\.(glb|obj|stl)$/i.test(name)) throw Error('Invalid mesh filename.');
  const used=new Set(Array.from(existing, key=>String(key).toLowerCase()));
  if(!used.has(name.toLowerCase())) return name;
  const dot=name.lastIndexOf('.');
  const base=name.slice(0,dot), extension=name.slice(dot);
  for(let i=2;i<=10001;i++){
    const suffix='-'+i+extension;
    const candidate=base.slice(0,100-suffix.length)+suffix;
    if(!used.has(candidate.toLowerCase())) return candidate;
  }
  throw Error('Too many imported assets with the same name.');
}
