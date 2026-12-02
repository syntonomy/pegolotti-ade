/** Per-need integer-pack plans. Sources and prices are never inferred here.
 * The caller quotes complete supplier baskets after these physical allocations. */
const gcd=(a,b)=>{while(b)[a,b]=[b,a%b];return a<0n?-a:a;};
function decimal(value){
 const match=String(value).match(/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
 if(!match)throw TypeError('Quantité décimale finie requise.');
 const shift=Number(match[4]||0)-(match[3]||'').length,n=BigInt((match[1]||'')+match[2]+(match[3]||''));
 return shift>=0?{n:n*10n**BigInt(shift),d:1n}:{n,d:10n**BigInt(-shift)};
}
const compare=(a,b)=>a.n*b.d<b.n*a.d?-1:a.n*b.d>b.n*a.d?1:0;
export function wholePackBoundsV39({demand,content,capQuantity,stockPacks}){
 const d=decimal(demand),c=decimal(content);
 if(c.n<=0n||!Number.isSafeInteger(stockPacks)||stockPacks<0)throw TypeError('Contenu positif et stock entier connus requis.');
 const numerator=d.n*c.d,denominator=d.d*c.n,min=Number((numerator+denominator-1n)/denominator);
 const cap=capQuantity==null?null:decimal(capQuantity),max=cap?Math.min(stockPacks,Number(cap.n*c.d/(cap.d*c.n))):stockPacks;
 return {min,max};
}
const signature=lines=>lines.map(l=>[l.offerId,l.packs,l.deliveryDay].join(':')).sort().join('|');

/** All single-offer anchors are kept even when a later combinatorial bound is
 * reached. No unit-price ranking discards an offer or a more expensive prefix. */
export function buildOpportunityNeedPlansV39({need,lines,capQuantity=null,maxSuppliers,allowSplits=true,maxPlans=2000,maxVisits=100000,shouldStop=()=>false}){
 const demand=decimal(need.demand),cap=capQuantity==null?null:decimal(capQuantity),groups=new Map(),plans=[],seen=new Set(),restrictions=[];
 let visits=0,complete=true,bounded=false;
 for(const line of lines){const q=decimal(line.quantity);if(q.n<=0n||cap&&compare(q,cap)>0)continue;const values=groups.get(line.offerId)||[];if(!values.some(old=>old.packs===line.packs))values.push(line);groups.set(line.offerId,values);}
 const keep=chosen=>{const key=signature(chosen);if(seen.has(key))return;seen.add(key);plans.push(chosen);};
 for(const values of groups.values())for(const line of values)if(compare(decimal(line.quantity),demand)>=0)keep([line]);
 if(!allowSplits)return {plans,complete:true,visits:0,restrictions:[],singleOfferAnchors:plans.length};
 const singleOfferAnchors=plans.length,entries=[...groups.values()];
 // A catalogue may legally contain 20 000 offers. Keep their individual
 // anchors rather than overflowing the JavaScript stack while combining them.
 if(entries.length>256)return {plans,complete:false,visits:0,restrictions:['per_need_allocation_dimension_bounded'],singleOfferAnchors};
 const all=[demand,...(cap?[cap]:[]),...lines.map(l=>decimal(l.quantity))],scale=all.reduce((s,q)=>s/gcd(s,q.d)*q.d,1n),ticks=q=>q.n*(scale/q.d),lo=ticks(demand),hi=cap?ticks(cap):entries.reduce((sum,values)=>sum+values.reduce((max,l)=>{const q=ticks(decimal(l.quantity));return q>max?q:max;},0n),0n);
 const choices=entries.map(values=>values.map(line=>({line,quantity:ticks(decimal(line.quantity))}))),suffix=new Array(choices.length+1).fill(0n);
 for(let i=choices.length-1;i>=0;i--)suffix[i]=suffix[i+1]+choices[i].reduce((max,row)=>row.quantity>max?row.quantity:max,0n);
 const selected=[],suppliers=new Map();
 function visit(index,quantity){
  if(bounded)return;
  if(++visits>maxVisits||shouldStop()){complete=false;bounded=true;restrictions.push('per_need_allocation_visits_bounded');return;}
  if(quantity>hi||quantity+suffix[index]<lo)return;
  if(index===choices.length){if(quantity>=lo&&selected.length>1){if(plans.length>=Math.max(maxPlans,singleOfferAnchors)){complete=false;bounded=true;restrictions.push('per_need_allocation_plans_bounded');return;}keep([...selected]);}return;}
  visit(index+1,quantity);
  for(const row of choices[index]){
   const supplier=row.line.supplierId;if(!suppliers.has(supplier)&&suppliers.size>=maxSuppliers)continue;
   suppliers.set(supplier,(suppliers.get(supplier)||0)+1);selected.push(row.line);visit(index+1,quantity+row.quantity);selected.pop();if(suppliers.get(supplier)===1)suppliers.delete(supplier);else suppliers.set(supplier,suppliers.get(supplier)-1);
   if(bounded)return;
  }
 }
 visit(0,0n);
 return {plans,complete,visits,restrictions:[...new Set(restrictions)],singleOfferAnchors};
}
