"use strict";
const el = id => document.getElementById(id);
const make = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
function idLink(id, code) {
  const query = new URLSearchParams({piece: id});
  if (code) query.set("code", code);
  if (editingLayout) query.set("layout", editingLayout);
  return "./?" + query;
}
const actionClass = "kt-control kt-control--primary action";
const groupedInventories = new Map();
let atlas, ref, rows, active, pieces, lookup;
let editingLayout;
const url = new URLSearchParams(location.search);
function link(text, href, cls) {
  const a = make("a",text,cls); a.href=href; return a;
}
function fig(src, caption, cls) {
  const f=make("figure",null,cls),box=make("div"),image=make("img");
  image.alt=caption; image.src=src;
  box.append(image); f.append(box,make("figcaption",caption)); return f;
}
function listSets() {
  rows = atlas.filter(r => r.zone === el("zone").value);
  el("map").replaceChildren(...rows.map(r=>new Option("Карта "+r.number,r.number)));
}
function scopes(zone) {
  if (zone.startsWith("Volkus")) return ["Volkus"];
  if (zone.startsWith("Bheta")) return ["Bheta-Decima"];
  if (zone.startsWith("Octarius")) return ["Octarius"];
  if (zone.startsWith("Squad")) return [zone,"Squad-Games","Gallowdark"];
  if (zone.startsWith("WTC ITD")) return [zone,"WTC ITD","Gallowdark"];
  if (zone.startsWith("WTC Open")) return [zone,"WTC Open","Mechelen"];
  return [zone];
}
function keyFor(code) {
  for (const zone of scopes(active.zone)) {
    const key=ref.keys.find(k=>k.zone===zone && k.code===code);
    if (key?.zone === "Gallowdark" && active.zone === "WTC ITD 2026") {
      const wall = lookup.get("wtc_gd_" + code.toLowerCase());
      if (wall) {
        const card = ref.zones.find(z=>z.name===active.zone)?.maps.find(m=>String(m.number)===active.number);
        return {...key, zone:"WTC ITD", symbol:wall.registeredSymbol, sourceUrl:card?.sourceUrl,
          assetIds:[wall.id], components:[]};
      }
    }
    if (key) return key;
  }
}
function keyPieces(key) {
  if (!key) return [];
  if(active.zone.startsWith("Squad") && /^[AB][1-4]$/.test(key.code)){
    const prefix=+active.number>=9?"sg_":"gd_";
    const p=lookup.get(prefix+key.code.toLowerCase());
    if(p)return [p];
  }
  const ids=key.assetIds || [];
  const direct=ids.map(id=>lookup.get(id)).filter(Boolean);
  if (["Tomb World","Gallowdark","WTC ITD"].includes(key.zone) && /^[AB][1-4]$/.test(key.code) && direct.length) return direct;
  const components=(key.components || []).flatMap(c=>typeof c==="string"?[c]:[c.id,c.assetId,...(c.assetIds||[])])
    .map(id=>lookup.get(id)||pieces.find(p=>p.zone===key.zone && p.name===id)).filter(Boolean);
  const whole=pieces.find(p=>p.assembly && p.officialCode===key.code && p.zone===key.zone);
  return [...new Set([whole,...direct,...components].filter(Boolean))];
}
function describe(hit, chosen) {
  const box=el("detail");
  box.replaceChildren();
  if (!hit) {
    el("title").textContent=active.zone==="Non-Specific Killzone"?"Свободная расстановка":"Террейн карты";
    box.append(make("p",active.zone==="Non-Specific Killzone"
      ?"На карте заданы цели и зоны высадки. Террейн для неё можно собрать из любого набора в редакторе."
      :"Нажмите метку на карте или модель в списке раскладки.","note"));
    return;
  }
  const key=hit.code?keyFor(hit.code):null;
  const options=hit.models?.length?hit.models.map(id=>lookup.get(id)).filter(Boolean):
    hit.model?[lookup.get(hit.model)].filter(Boolean):keyPieces(key);
  const p=chosen || options[0], name=hit.nameRu || p?.nameRu || p?.name || key?.name || "";
  el("title").textContent=(hit.code && name.startsWith(hit.code+" · ")?name:
    [hit.code,name].filter(Boolean).join(" · ")) || "Элемент террейна";
  const left=key?.symbol || p?.officialSymbol || p?.symbol;
  if (left || p?.preview) {
    const pair=make("div",null,"pair");
    if (hit.model && hit.x!=null) {
      const frame=make("figure"),holder=make("div"),crop=make("canvas"),img=el("map-img");
      const paint=()=>{
        if(!img.naturalWidth)return;
        crop.width=220;crop.height=160;
        const span=img.naturalWidth*.116,h=span*160/220;
        crop.getContext("2d").drawImage(img,hit.x*img.naturalWidth-span/2,hit.y*img.naturalHeight-h/2,span,h,0,0,220,160);
      };
      if(img.complete)paint();else img.addEventListener("load",paint,{once:true});
      holder.append(crop);frame.append(holder,make("figcaption","Фрагмент этой карты"));pair.append(frame);
    } else if (left) pair.append(fig(left,key?.symbol || p?.officialSymbol ? "Обозначение на схеме" : "Проекция модели сверху","atlas-symbol"));
    if (p?.preview) pair.append(fig(p.preview,"Модель из TTS"));
    box.append(pair);
  }
  if (key && options.length>1) {
    box.append(make("p",key.components?.length?"Детали и варианты сборки":"Модели для этого обозначения","note"));
    const choices=make("div",null,"choices");
    options.forEach(piece=>{
      const b=make("button",piece.nameRu || piece.name,"kt-control choice"+(piece===p?" active":""));
      b.setAttribute("aria-pressed",String(piece===p));
      b.onclick=()=>{
        describe(hit,piece);
        box.querySelector('.choice[aria-pressed="true"]').focus({preventScroll:true});
      };
      choices.append(b);
    });
    box.append(choices);
  }
  if (p) {
    box.append(make("p",p.name+" · "+p.width+" × "+p.height+"″","note"),link("Выбрать в редакторе",idLink(p.id,hit.code),actionClass));
  } else if (hit.code==="X" && active.zone==="Tomb World") {
    box.append(make("p","Торец относится к стене. Чтобы поставить её целиком, выберите ближайшее обозначение A или B на карте.","note"));
  } else {
    box.append(make("p", "Для этой метки соответствие отдельной модели TTS ещё не подтверждено.","note"));
  }
  if (key?.note) box.append(make("p",key.note,"note"));
  const sources=make("p",null,"note");
  if(key?.sourceUrl)sources.append(link(key.author || "Источник схемы",key.sourceUrl));
  if(key?.license==="CC BY 4.0")sources.append(" · ",link("CC BY 4.0","https://creativecommons.org/licenses/by/4.0/"));
  if(p?.source){if(sources.childNodes.length)sources.append(" · ");sources.append(link("Источник TTS",p.source));}
  if(sources.childNodes.length)box.append(sources);
  if(active.zone.startsWith("Squad") && +active.number<=8 && hit.code==="C1")
    box.append(make("p","Показан вариант этой секции из сохранения Squad-Games №9. Исполнение C1 в TTS для карт 1–8 отдельно не сверено.","note"));
}
function markSelected(container, selected) {
  const previous=container.querySelector('[aria-pressed="true"]');
  if (previous) {
    previous.setAttribute("aria-pressed","false");
    previous.classList.remove("active");
  }
  if (selected) {
    selected.setAttribute("aria-pressed","true");
    selected.classList.add("active");
  }
}
function inventory(grouped) {
  const root=el("inventory");root.replaceChildren();
  if (active.zone==="Non-Specific Killzone") {root.hidden=true;return;}
  root.hidden=false;
  const exact=Object.entries(active.inventory || {}).filter(([id])=>lookup.has(id));
  const grid=make("div",null,"inventory-grid");
  let items=grouped || exact.map(([id,count])=>({p:lookup.get(id),count}));
  if (!items.length) {
    const models=active.hits.flatMap(h=>keyPieces(keyFor(h.code)));
    items=[...new Set(models)].map(p=>({p}));
  }
  root.append(make("h2",grouped?"Террейн раскладки":exact.length?"Объекты в сохранении TTS":"Модели по легенде карты"));
  if (active.path) {
    const origin=link(active.path,"https://steamcommunity.com/sharedfiles/filedetails/?id="+active.workshop);
    const p=make("p",null,"note");p.append(origin);root.append(p);
  } else {
    root.append(make("p","Соответствия взяты из условных обозначений этой раскладки. Число экземпляров в TTS для неё не сверено.","note"));
  }
  items.forEach(({p,count,code,nameRu})=>{
    const b=make("button",null,"kt-control item"),im=make("img");im.src=p.preview;im.loading="lazy";im.alt="";
    b.setAttribute("aria-pressed","false");
    b.append(im,make("span",(nameRu||p.nameRu||p.name)+(count?" × "+count:"")));
    b.onclick=()=>{
      markSelected(el("hotspots"),null);
      markSelected(grid,b);
      el("marker").selectedIndex=-1;
      describe({model:p.id,code,nameRu});
      el("title").focus({preventScroll:true});
      el("title").scrollIntoView({block:"nearest"});
    };
    grid.append(b);
  });
  root.append(grid);
}
async function showInventory(card) {
  const map = active;
  if (!card || !["Tomb World", "Gallowdark", "WTC ITD 2026", "Squad-Games Gallowdark+"].includes(map.zone)) {
    inventory();
    return;
  }
  if (!groupedInventories.has(card.id)) {
    el("inventory").hidden = true;
    try {
      const layout = await load("layouts/" + encodeURIComponent(card.id) + ".json");
      const counts = new Map();
      for (const o of layout.objects.filter(o => o.kind === "terrain")) {
        const key = o.piece + "/" + (o.code || "");
        if (!counts.has(key)) counts.set(key, {p:lookup.get(o.piece), code:o.code, nameRu:o.nameRu, count:0});
        counts.get(key).count++;
      }
      groupedInventories.set(card.id, [...counts.values()].filter(item => item.p));
    } catch {
      if (active === map) inventory();
      return;
    }
  }
  if (active === map) inventory(groupedInventories.get(card.id));
}
function drawMap() {
  active=rows.find(r=>r.number===el("map").value) || rows[0];
  const group=ref.zones.find(z=>z.name===active.zone);
  const refMap=group?.maps?.find(m=>String(m.number)===active.number);
  el("open-layout").hidden=!refMap;
  if (refMap) el("open-layout").href="./?"+new URLSearchParams({layout:refMap.id});
  let mapImage=el("map-img");
  if (!mapImage) {
    mapImage=make("img");
    mapImage.id="map-img";
    el("diagram").prepend(mapImage);
  }
  mapImage.alt=active.zone+" · карта "+active.number;
  mapImage.src=refMap?.image || active.image;
  el("source-map").href=active.image;
  el("source-map").hidden=false;
  const hs=el("hotspots");hs.replaceChildren();
  const picker=el("marker");
  picker.replaceChildren();
  picker.closest("label").hidden=!active.hits.length;
  el("highlight").disabled=!active.hits.length;
  const names=active.hits.map(h=>h.code || lookup.get(h.model)?.nameRu || lookup.get(h.model)?.name || "Террейн");
  const occurrences=new Map();
  let first;
  for (const [index,h] of active.hits.entries()) {
    const b=make("button",null,"dot");
    const label=names[index], count=(occurrences.get(label)||0)+1;
    occurrences.set(label,count);
    const name=names.indexOf(label)===names.lastIndexOf(label)?label:label+" ("+count+")";
    picker.add(new Option(name,String(index)));
    b.setAttribute("aria-pressed","false");
    b.setAttribute("aria-label",name);b.title=name;b.style.left=h.x*100+"%";b.style.top=h.y*100+"%";
    b.onclick=()=>{
      markSelected(hs,b);
      markSelected(el("inventory"),null);
      picker.value=String(index);
      describe(h);
    };
    hs.append(b);
    if (!first || h.code==="A" || (h.code==="A1" && !first.title.startsWith("A1"))) first=b;
  }
  picker.onchange=()=>hs.children[picker.selectedIndex]?.click();
  hs.classList.toggle("visible",el("highlight").checked);
  el("status").textContent=active.hits.length?"Интерактивных меток · "+active.hits.length:"Карта целей и высадки";
  const locationQuery = new URLSearchParams({zone:active.zone,map:active.number});
  if (editingLayout) locationQuery.set("editing", editingLayout);
  history.replaceState(null,"","?"+locationQuery);
  showInventory(refMap);
  if (first) first.click();else describe(null);
}
async function load(name) {
  const r=await fetch(name);if(!r.ok)throw Error(name+" "+r.status);return r.json();
}
Promise.all([load("atlas-data.json"),load("reference/index.json"),load("terrain/catalog.json")])
  .then(([maps,reference,terrain])=>{
    atlas=maps;ref=reference;pieces=terrain.pieces;lookup=new Map(pieces.map(p=>[p.id,p]));
    if (ref.zones.some(z => z.maps.some(m => m.id === url.get("editing")))) {
      editingLayout = url.get("editing");
      document.querySelector('.studio-nav a[href="./"]').href = "./?" + new URLSearchParams({layout:editingLayout});
    }
    const zones=[...new Set(atlas.map(r=>r.zone))];el("total").textContent=atlas.length+" карт · "+zones.length+" наборов";
    el("zone").replaceChildren(...zones.map(z=>new Option(z,z)));
    el("zone").value=zones.includes(url.get("zone"))?url.get("zone"):"Volkus 2025";
    el("zone").disabled=false;el("map").disabled=false;
    listSets();if(rows.some(r=>r.number===url.get("map"))) el("map").value=url.get("map");
    el("zone").onchange=()=>{listSets();drawMap();};el("map").onchange=drawMap;
    el("highlight").onchange=()=>el("hotspots").classList.toggle("visible",el("highlight").checked);
    drawMap();
  }).catch(()=>{
    el("status").replaceChildren("Не удалось загрузить карты. ",link("Попробовать снова",location.href));
  });
