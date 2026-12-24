// External documentation handoff, not a network client: no fetch, response,
// scene interpolation, path credentials, local endpoint or arbitrary scheme.
const URL_PATTERN=/^https:\/\/([a-z0-9.-]+)(\/[A-Za-z0-9._~-]+)*\/?$/;
const LABEL=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const blockedLast=new Set(['local','localhost','test','invalid','home','lan','internal','onion']);
export function reviewExternalLink(input){
 if(typeof input!=='string'||input.length>512||!URL_PATTERN.test(input)||input.includes('//',8))throw Error('Use a static HTTPS documentation link without query, fragment, credentials or port.');
 const match=input.match(URL_PATTERN),host=match[1],labels=host.split('.');
 if(host.length>253||labels.length<2||labels.some(x=>!LABEL.test(x)||x.startsWith('xn--'))||
    !/^[a-z]{2,24}$/.test(labels.at(-1))||blockedLast.has(labels.at(-1))||
    host==='appassets.androidplatform.net'||host.endsWith('.appassets.androidplatform.net')||
    input.slice(8+host.length).split('/').some(s=>s==='.'||s==='..'))throw Error('Unsupported public HTTPS documentation hostname or path.');
 const parsed=new URL(input);
 if(parsed.hostname!==host||parsed.username||parsed.password||parsed.port||parsed.search||parsed.hash)throw Error('Invalid external documentation URL.');
 return {url:input,origin:'https://'+host};
}
