(function(root){
'use strict';
const $=selector=>document.querySelector(selector),esc=value=>KTCards.esc(String(value??''));
const labels={selectionCards:'Состав',teamCards:'Правила команды',strategicPloys:'Strategic Ploys',firefightPloys:'Firefight Ploys',equipment:'Equipment',tokenCards:'Жетоны и маркеры',operatives:'Оперативники',lorePages:'Картинки и лор'};
let cloud,adapter,view='editor',requestVersion=0,query='',offset=0,publication,publicationSection='selectionCards',busy=false,busyAction='',deleteTarget=null,renameTarget=null,libraryTeams=[];
const date=value=>root.KTUI.date(value,{time:true});
function canLeavePublication(){return root.KTReviews.canLeave()&&root.KTDiscussion.canLeave()}
function resetPublicationPanels(){root.KTReviews.reset();root.KTDiscussion.reset()}
function statusText(element,value){
 const text=root.KTUI?.text(value)||value;
 if(element.textContent!==text)element.textContent=text;
}
function status(){
 if(!adapter)return;
 const entry=cloud?.state(adapter.getData().team.id),guest=!root.KTAccount.id;
 if(entry?.approval)adapter.setApproval?.(entry.approval.granted);
 const message=guest?'Гостевой режим · войдите, чтобы сохранить или опубликовать команду':entry?.error?'Правки ещё не сохранены в аккаунте · повторите попытку':'';
 statusText($('#cloud-status'),message);
 $('#cloud-status').hidden=!message;
 $('#cloud-status').dataset.state=entry?.error?'error':'';
 $('#cloud-status').title=entry?.error||'';
 $('#publish-team').disabled=busy;
 statusText($('#publish-team'),busy&&busyAction==='publish'?'Публикую…':entry?.listed?'Обновить публикацию':'Опубликовать');
 $('#save-json').disabled=busy;
 statusText($('#save-json'),busy&&busyAction==='save'?'Сохраняю…':'Сохранить команду');
 $('#retry-cloud').hidden=!entry?.error&&!!cloud?.isReady()||guest;
 $('.cloud-indicator').hidden=!message&&$('#retry-cloud').hidden;
 if(view==='drafts'&&cloud)renderDrafts();
 for(const button of document.querySelectorAll('[data-rename-draft],[data-rename-publication],[data-delete-draft],[data-delete-publication]'))button.disabled=busy;
}
function track(project,serialized){if(cloud)cloud.track(project,serialized);status()}
function authorLink(team){
 if(!team.author)return '';
 const href=(root.KTCompanion?.serviceUrl('tournament')||'/tournament')+'#/players/'+encodeURIComponent(team.author.id);
 return 'Автор: <a href="'+esc(href)+'">'+esc(team.author.name)+'</a>';
}
function approvalBadge(team){
 return team.approval?.granted?'<img class="team-approval-seal" src="/studio/'+KTCards.APPROVAL_ASSET+'" alt="Seal Of Approval" title="Seal Of Approval" width="64" height="64" loading="lazy">':'';
}
function approvalText(approved){return root.KTUI?.locale()==='en'?(approved?'Revoke Seal Of Approval':'Grant Seal Of Approval'):(approved?'Отозвать Seal Of Approval':'Выдать Seal Of Approval')}
const tr=(ru,en)=>root.KTUI?.locale()==='en'?en:ru;
let teamFilter='all',teamQuery='';
function logoImage(team){
 return KTModel.isLogo(team.logo)?'<img class="team-tile-logo" src="'+esc(team.logo)+'" alt="" width="96" height="96" loading="lazy">':'';
}
function publicationName(id,name){
 const label=name||tr('Без названия','Untitled');
 return root.KTEntityLinks.team(root.KTCustomKillTeams.encode(id,label),label);
}
function card(team){
 const logo=logoImage(team);
 return `<article class="team-tile">
  <div class="team-tile-top"><span class="team-state">ОПУБЛИКОВАНО</span>${team.contestEntry?'<span class="team-state">На конкурс</span>':''}<span>v. ${esc(team.version||'1.0')}</span></div>
  ${logo||team.approval?.granted?'<div class="team-tile-brand">'+logo+approvalBadge(team)+'</div>':''}
  <h2>${publicationName(team.id,team.name)}</h2><p>${esc(team.subtitle||tr('Авторская команда Kill Team','Custom Kill Team'))}</p>
  <p class="team-author">${authorLink(team)}</p>${root.KTReviews.summary(team.ratingSummary,team.id)}${root.KTDiscussion.countButton(team.commentCount,team.id)}
  <div class="team-tile-meta"><span>${esc(date(team.updatedAt))}</span></div>
  <div class="team-tile-actions">
   <button class="primary" data-open-publication="${esc(team.id)}">Смотреть команду</button>
   ${team.canRename?`<button data-rename-publication="${esc(team.id)}" ${busy?'disabled':''}>Переименовать</button>`:''}
   ${team.canDeletePublication?`<button class="danger" data-delete-publication="${esc(team.id)}" ${busy?'disabled':''}>Удалить команду</button>`:''}
  </div></article>`;
}
function teamFilters(){
 return [
  ['all',tr('Все','All'),()=>true],
  ['draft',tr('Черновики','Drafts'),t=>!t.publicationId],
  ['listed',tr('Опубликованные','Published'),t=>t.listed],
  ['changed',tr('С изменениями','With changes'),t=>t.listed&&t.hasChanges||t.playtestId&&t.playtestChanges],
  ['withdrawn',tr('Снятые','Withdrawn'),t=>t.publicationId&&!t.listed],
  ['link',tr('Плейтесты','Playtests'),t=>t.playtestId]
 ];
}
function teamFeedback(team){
 const id=esc(team.publicationId),value=team.ratingSummary;
 const score=value?.overallAverage!=null?'★ '+value.overallAverage.toFixed(1)+' · ':'';
 return `<div class="my-team-feedback">
  <button data-open-reviews="${id}">${score}${tr('Обзоры','Reviews')} · ${value?.count||0}</button>
  <button data-open-discussion="${id}">${tr('Комментарии','Comments')} · ${team.commentCount||0}</button>
 </div>`;
}
function copyButton(playtest){
 const label=playtest?tr('Копировать ссылку на плейтест','Copy playtest link'):tr('Копировать ссылку на публикацию','Copy publication link');
 return `<button data-team-action="${playtest?'copy-playtest':'copy'}" title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2"/></svg></button>`;
}
function teamCard(team){
 const id=esc(team.id),listed=team.listed,link=team.playtestId,withdrawn=team.publicationId&&!listed;
 const [state,label]=withdrawn?['withdrawn',tr('Снято с публикации','Withdrawn')]:
  !listed?['draft',tr('Черновик','Draft')]:
  team.hasChanges?['changed',tr('Есть изменения','Unpublished changes')]:['listed',tr('Опубликовано','Published')];
 const action=(key,title,css='')=>`<button class="${css}" data-team-action="${key}" ${busy?'disabled':''}>${title}</button>`;
 const name=team.name||tr('Без названия','Untitled');
 const edition=(text,version,stamp)=>`<div><span>${text} <b>v. ${esc(version||'1.0')}</b></span><time>${esc(date(stamp))}</time></div>`;
 const publish=tr('Опубликовать черновик','Publish draft'),restore=tr('Вернуть публикацию','Restore publication');
 const share=tr('Плейтест по ссылке','Share for playtesting');
 const logo=logoImage(team);
 let next='';
 if(withdrawn)next=action('restore',restore);
 else if(!listed)next=action('publish',tr('Опубликовать','Publish'));
 else if(team.hasChanges)next=action('publish',tr('Обновить публикацию','Update publication'));
 return `<article class="team-tile my-team" data-team-id="${id}" data-ui-skip>
  <div class="my-team-head">
   <span class="my-team-state is-${state}">${label}</span>
   ${listed&&team.contestEntry?`<span class="my-team-contest">${tr('На конкурс','Contest')}</span>`:''}
   <details class="my-team-menu">
    <summary aria-label="${tr('Действия','Actions')} · ${esc(name)}">•••</summary>
    <div>
     <button data-rename-draft="${id}">${tr('Переименовать','Rename')}</button>
     ${action('duplicate',tr('Дублировать','Duplicate'))}
     ${listed?action('contest',team.contestEntry?tr('Снять с конкурса','Leave contest'):tr('На конкурс','Enter contest')):''}
     ${withdrawn?action('publish',publish):''}
     ${link?action('revoke',tr('Отозвать ссылку на плейтест','Revoke playtest link')):team.publicationId?action('playtest',share):''}
     ${listed?action('withdraw',tr('Снять с публикации','Unpublish')):''}
     <button class="danger" data-delete-draft="${id}">${tr('Удалить команду','Delete team')}</button>
    </div>
   </details>
  </div>
  ${logo||team.approval?.granted?`<div class="team-tile-brand">${logo}${approvalBadge(team)}</div>`:''}
  <h2>${listed && team.publicationId ? publicationName(team.publicationId, name) : `<button type="button" class="draft-name" data-open-draft="${id}">${esc(name)}</button>`}</h2><p>${esc(team.subtitle||tr('Авторская команда Kill Team','Custom Kill Team'))}</p>
  <div class="my-team-info">
   ${team.error?`<div class="my-team-error">${tr('Правки не сохранены','Edits not saved')}${action('retry',tr('Повторить','Retry'))}</div>`:team.dirty||team.saving?`<small>${tr('Сохраняю…','Saving…')}</small>`:''}
   ${listed?teamFeedback(team):''}
   ${team.publicationId?edition(listed?tr('В библиотеке','Library'):tr('Публикация','Last release'),team.publishedVersion,team.publishedAt):''}
   ${edition(tr('Черновик','Draft'),team.version,team.updatedAt)}
  </div>
  ${link?`<div class="my-team-playtest">
   <button data-team-action="view-playtest" title="${tr('Смотреть плейтест','View playtest')}">
    ${tr('Плейтест','Playtest')} v. ${esc(team.playtestVersion||'1.0')}<time>${esc(date(team.playtestedAt))}</time>
   </button>
   ${team.playtestChanges?`<button data-team-action="playtest" aria-label="${tr('Обновить плейтест','Update playtest')}" ${busy?'disabled':''}>${tr('Обновить','Update')}</button>`:''}
   ${copyButton(true)}
  </div>`:''}
  <div class="my-team-actions">
   <button class="primary" data-open-draft="${id}">${tr('Редактировать','Edit')}</button>
   ${listed?`<button data-team-action="view" aria-label="${tr('Смотреть публикацию','View publication')}">${tr('Публикация','Publication')}</button>${copyButton(false)}`:
    withdrawn?action('previous',tr('Смотреть версию','View version')):link?'':action('playtest',share)}
  </div>
  <div class="my-team-next">${next}</div>
 </article>`;
}
function syncViewLocation(){
 const hash='#/'+view;
 if(root.location.hash!==hash)root.history.replaceState(root.history.state,'',root.location.pathname+root.location.search+hash);
}
function showEditor(){++requestVersion;view='editor';$('.workspace').hidden=false;$('#studio-workspace').classList.remove('my-teams-view');$('#community-panel').hidden=true;updateTabs();syncViewLocation()}
function renderDrafts(){
 const teams=cloud.list().sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||''));
 const matches=teams.filter(team=>[team.name,team.subtitle,team.publishedName,team.playtestName].some(value=>(value||'').toLowerCase().includes(teamQuery)));
 const filters=teamFilters(),filtered=matches.filter(filters.find(([key])=>key===teamFilter)[2]);
 const buttons=filters.map(([key,label,include])=>`<button data-team-filter="${key}" aria-pressed="${key===teamFilter}" data-ui-skip>${label} <span>${matches.filter(include).length}</span></button>`).join('');
 const controls=$('#my-teams-filters');
 if(controls.innerHTML!==buttons)controls.innerHTML=buttons;
 const list=$('#community-list');
 const openId=list.querySelector('.my-team-menu[open]')?.closest('[data-team-id]').dataset.teamId;
 const empty=teams.length?tr('Команды не найдены. Измените фильтр или запрос.','No teams found. Try a different filter or search.'):tr('Создайте первую команду. Черновик сохранится автоматически.','Create your first team. Your draft will save automatically.');
 list.innerHTML=filtered.length?filtered.map(teamCard).join(''):`<p class="community-empty" data-ui-skip>${empty}</p>`;
 // A save or refresh can finish while the author is choosing another action.
 if(openId)list.querySelector('[data-team-id="'+CSS.escape(openId)+'"] .my-team-menu')?.setAttribute('open','');
}
function updateTabs(){
 $('#studio-workspace > header').hidden=view!=='editor';
 for(const tab of document.querySelectorAll('[data-studio-view]')){
  const active=tab.dataset.studioView===view;
  tab.classList.toggle('active',active);tab.setAttribute('aria-pressed',String(active));
 }
}
async function show(next){
 if(next==='editor'){showEditor();return}
 if(next==='drafts'&&!root.KTAccount.id){
  // Startup reveals the workspace after init resolves. Do not make it wait
  // for a login dialog inside that still-hidden workspace.
  void (async()=>{try{await root.KTAccount.requireLogin('drafts')}catch(error){adapter.toast(error.message)}finally{syncViewLocation()}})();
  return;
 }
 view=next;$('#studio-workspace').classList.toggle('my-teams-view',next==='drafts');$('.workspace').hidden=true;$('#community-panel').hidden=false;updateTabs();
 syncViewLocation();
 $('#community-title').textContent=next==='drafts'?'Мои команды':'Библиотека команд';
 $('#community-description').textContent=next==='drafts'?'Управляйте черновиками, публикациями и ссылками на плейтесты.':'Все команды, опубликованные на сайте. Откройте команду, чтобы посмотреть состав, правила и карточки.';
 $('#library-controls').hidden=next!=='library';$('#my-teams-controls').hidden=next!=='drafts';
 const create=$('#community-new'),actions=$(next==='library'?'#library-controls':'.community-heading');
 create.classList.toggle('primary',next==='drafts');
 if(create.parentElement!==actions)actions.append(create);
 const version=++requestVersion;
 $('#community-list').innerHTML='<p class="community-empty">Загружаю команды…</p>';$('#library-pages').innerHTML='';
 try{
  if(next==='drafts'){
   let error;try{await cloud.connect(true)}catch(e){error=e}
   if(version!==requestVersion)return;
   renderDrafts();
   if(error)$('#community-list').insertAdjacentHTML('afterbegin','<p class="community-empty">Хранилище недоступно. Показываю ранее загруженный список черновиков.</p>');
  }else{
   const params=new URLSearchParams({q:query,offset:String(offset)});
   const contest=$('#library-contest').checked,approved=$('#library-approved').checked;
   if(contest)params.set('contest','true');
   if(approved)params.set('approved','true');
   const result=await api('/api/library?'+params);
   if(version!==requestVersion)return;
   libraryTeams=result.teams;
   $('#community-list').innerHTML=result.teams.length?result.teams.map(team=>card(team)).join(''):'<p class="community-empty">'+(query||contest||approved?'По вашему запросу команд не найдено.':'Пока никто не опубликовал команду. Ваша может стать первой.')+'</p>';
   $('#library-pages').innerHTML=(offset?'<button id="library-prev">← Назад</button>':'')+'<span>Команд: '+result.total+'</span>'+(offset+result.teams.length<result.total?'<button id="library-next">Дальше →</button>':'');
  }
 }catch(error){if(version===requestVersion)$('#community-list').innerHTML='<div class="community-empty"><p>'+esc(error.message)+'</p><button id="reload-community">Повторить</button></div>'}
}
async function openDraft(id){
 try{
  const entry=cloud.state(id);
  if(entry?.dirty){if(cloud.pendingProject(id)){await hydratePending(id)}else await adapter.openLocal(id);showEditor();return}
  const remote=await cloud.api('/api/drafts/'+encodeURIComponent(id));
  if(await adapter.openData(remote.project)){cloud.accept(remote);showEditor();status()}
 }catch(error){adapter.toast('Не удалось открыть черновик: '+error.message)}
}
async function hydratePending(id){
 const pending=cloud.pendingProject(id);if(!pending)return true;
 const expected=JSON.stringify(adapter.getData());
 if(!await adapter.openData(pending.project,expected))return false;
 // openData guards edits while its storage awaits. A new cloud generation can
 // also appear during that await; never attach its lineage to this older copy.
 if(cloud.pendingProject(id)?.key!==pending.key)return false;
 cloud.adoptPending(id,pending.key);return true;
}
async function beginRename(id,draft){
 if(busy||!cloud)return;
 busy=true;busyAction='rename';status();
 try{
  let team=draft?cloud.state(id):libraryTeams.find(team=>team.id===id);
  if(!team||(!draft&&!team.canRename))return;
  if(draft&&!team.revision){await cloud.save(id);team=cloud.state(id)}
  if(!team?.revision)throw Error('Сначала сохраните команду в аккаунте.');
  renameTarget={id:draft?team.id:team.projectId,revision:team.remoteRevision??team.revision,publicationId:draft?(team.listed?team.publicationId:null):team.id};
  $('#rename-project-name').value=team.name||'';
  $('#rename-project-description').textContent=renameTarget.publicationId?
   tr('Название изменится в черновике и в библиотеке. Остальные правки останутся личными.','The name will change in your draft and the library. Other edits will stay private.'):
   tr('Новое название появится только в черновике.','Only your draft will be renamed.');
  $('#rename-project-error').textContent='';$('#review-rename-project').hidden=true;
  $('#rename-project-dialog').showModal();$('#rename-project-name').focus();$('#rename-project-name').select();
 }catch(error){adapter.toast(error.message)}finally{busy=false;busyAction='';status()}
}
async function renameProject(event){
 event.preventDefault();if(busy||!renameTarget)return;
 const name=$('#rename-project-name').value.trim();
 if(!name){$('#rename-project-error').textContent='Введите название команды.';return}
 busy=true;busyAction='rename';status();
 for(const field of $('#rename-project-dialog').querySelectorAll('input,button'))field.disabled=true;
 $('#rename-project-error').textContent='';
 try{
  const result=await cloud.rename(renameTarget.id,name,renameTarget.revision);
  if(publication?.id===renameTarget.publicationId){publication.project.team.name=result.name;publication.name=result.name;renderPublication()}
  $('#rename-project-dialog').close();renameTarget=null;adapter.toast('Название команды изменено.');await show(view);
 }catch(error){$('#rename-project-error').textContent=error.message;$('#review-rename-project').hidden=error.status!==409}
 finally{busy=false;busyAction='';for(const field of $('#rename-project-dialog').querySelectorAll('input,button'))field.disabled=false;status()}
}
function confirmDelete(id){
 if(busy)return;
 const team=cloud?.state(id);if(!team)return;
 deleteTarget={id,name:team.name||'Без названия',revision:team.remoteRevision??team.revision??0};
 $('#delete-project-description').textContent=tr('Команда «'+deleteTarget.name+'» будет удалена вместе с черновиком, публикацией, ссылками на плейтест и TTS, обзорами и обсуждением. Отменить удаление нельзя.','Deleting “'+deleteTarget.name+'” removes its draft, publication, playtest and TTS links, reviews and comments. This cannot be undone.');
 $('#delete-project-error').textContent='';$('#review-delete-project').hidden=true;$('#delete-project-dialog').showModal();
}
function confirmDeletePublication(id){
 if(busy||!cloud)return;
 const team=publication?.id===id&&$('#publication-dialog').open?publication:libraryTeams.find(item=>item.id===id);
 if(!team?.canDeletePublication||!canLeavePublication())return;
 deleteTarget={id,revision:team.revision,publication:true};
 $('#delete-project-description').textContent='Команда «'+(team.name||'Без названия')+'» автора '+(team.author?.name||'')+' будет удалена из библиотеки и черновиков автора вместе с TTS-ссылками, обзорами и обсуждениями. Отменить удаление нельзя.';
 $('#delete-project-error').textContent='';$('#review-delete-project').hidden=true;$('#delete-project-dialog').showModal();
}
async function deleteProject(){
 if(busy||!deleteTarget||!$('#delete-project-dialog').open)return;
 const {id,revision,publication:moderation}=deleteTarget;busy=true;busyAction='delete';
 $('#confirm-delete-project').disabled=true;$('#cancel-delete-project').disabled=true;$('#delete-project-error').textContent='';status();
 try{
  if(moderation){
   await cloud.connect();
   await cloud.api('/api/admin/library/'+encodeURIComponent(id),{method:'DELETE',body:JSON.stringify({revision})});
   if(publication?.id===id){resetPublicationPanels();$('#publication-dialog').close();publication=null}
   // Refresh tombstones if the superadmin removed their own publication.
   void cloud.connect(true).catch(error=>adapter.toast(error.message));
   offset=0;
  }else await cloud.remove(id,revision);
  deleteTarget=null;$('#delete-project-dialog').close();
  adapter.toast('Команда удалена.');await show(moderation?'library':'drafts');
 }catch(error){$('#delete-project-error').textContent=error.message;$('#review-delete-project').hidden=error.status!==409}
 finally{busy=false;busyAction='';$('#confirm-delete-project').disabled=false;$('#cancel-delete-project').disabled=false;status()}
}
function renderPublication(){
 const project=publication.project;
 const mode=publication.mode,playtest=mode==='playtest';
 $('#publication-source').textContent=playtest?tr('Плейтест','Playtest'):mode?tr('Сохранённая публикация','Saved publication'):tr('КОМАНДА ИЗ БИБЛИОТЕКИ','LIBRARY TEAM');
 $('#publication-link').hidden=mode==='previous';
 let diceButton=$('#publication-dice');
 if(!diceButton){diceButton=document.createElement('button');diceButton.id='publication-dice';diceButton.textContent='Кубик с логотипом';$('.publication-actions').append(diceButton)}
 diceButton.hidden=!!mode;
 diceButton.disabled=!!mode||!KTModel.isLogo(project.team.logo);
 let deleteButton=$('#publication-delete');
 if(!deleteButton){deleteButton=document.createElement('button');deleteButton.id='publication-delete';deleteButton.className='danger';deleteButton.textContent='Удалить команду';$('.publication-actions').append(deleteButton)}
 deleteButton.hidden=!publication.canDeletePublication;deleteButton.dataset.deletePublication=publication.id;deleteButton.disabled=busy;
 let approvalButton=$('#publication-approval');
 if(!approvalButton){approvalButton=document.createElement('button');approvalButton.id='publication-approval';approvalButton.dataset.uiSkip='';$('.publication-actions').append(approvalButton)}
 approvalButton.hidden=!publication.canManageApproval;approvalButton.disabled=busy;approvalButton.textContent=approvalText(publication.approval?.granted);
 approvalButton.classList.toggle('danger',!!publication.approval?.granted);
 $('#publication-title').innerHTML=mode ? esc(project.team.name) : publicationName(publication.id,project.team.name);
 $('#publication-info').textContent=tr('Версия ','Version ')+(project.team.version||'1.0')+' · '+(playtest?'':tr('опубликовано ','published '))+date(publication.updatedAt);
 $('#publication-author').innerHTML=authorLink(publication);
 const sections=mode?labels:{...labels,reviews:(root.KTUI?.text('Обзоры')||'Обзоры')+' · '+(publication.ratingSummary?.count||0),discussion:(root.KTUI?.text('Обсуждение')||'Обсуждение')+' · '+(publication.commentCount||0)};
 $('#publication-nav').innerHTML=Object.entries(sections).map(([key,label])=>'<button data-publication-section="'+key+'" class="'+(key===publicationSection?'active':'')+'">'+label+'</button>').join('');
 let reviewPanel=$('#publication-reviews');
 if(!reviewPanel){reviewPanel=document.createElement('section');reviewPanel.id='publication-reviews';$('#publication-cards').after(reviewPanel)}
 let discussionPanel=$('#publication-discussion');
 if(!discussionPanel){discussionPanel=document.createElement('section');discussionPanel.id='publication-discussion';reviewPanel.after(discussionPanel)}
 reviewPanel.hidden=publicationSection!=='reviews';discussionPanel.hidden=publicationSection!=='discussion';$('#publication-cards').hidden=['reviews','discussion'].includes(publicationSection);
 if(['reviews','discussion'].includes(publicationSection))return;
 const cards=project[publicationSection]||[],assets={...KTPageBackground.previewAssets(),'assets/paper.jpg':'assets/paper.jpg'};
 for(const card of [...project.operatives,...project.teamCards,...(project.lorePages||[]).flatMap(page=>page.images)])if(card.image)assets[card.image]=card.image;
 $('#publication-cards').dataset.section=publicationSection;
 $('#publication-cards').innerHTML=cards.length?cards.map((item,index)=>{
  const rendered=publicationSection==='lorePages'?KTLore.renderPage(item,project,assets):KTCards.renderCard(item,project,assets,index);
  return '<section class="published-card"><h3>'+esc(item.name||'Пустая карточка')+'</h3>'+rendered.map((side,sideIndex)=>'<div class="physical-card '+(publicationSection==='lorePages'?'lore-page':item.kind==='operative'?'landscape':'portrait')+'">'+KTCards.inlineSVG(side.svg,'publication-'+publicationSection+'-'+index+'-'+sideIndex)+'</div>').join('')+'</section>';
 }).join(''):'<p class="community-empty">В этом разделе нет карточек.</p>';
}
function openSnapshot(mode,id){
 return openPublication(id,'selectionCards',null,mode);
}
async function openPublication(id,section='selectionCards',focusId=null,mode=null){
 if(!canLeavePublication())return;
 resetPublicationPanels();
 const key=encodeURIComponent(id),version=++requestVersion;
 try{
  const result=mode==='playtest'?await api('/api/playtest',{headers:{'X-Studio-Playtest':id}}):
   await api(mode==='previous'?'/api/drafts/'+key+'/publication':'/api/library/'+key);
  if(version!==requestVersion)return;
  publication={...result,id,mode,project:KTModel.validate(KTModel.migrate(result.project))};
  publicationSection=section;
  $('#publication-export-status').textContent='';renderPublication();
  if(!$('#publication-dialog').open)$('#publication-dialog').showModal();
  if(section==='reviews')openReviews(focusId);
  if(section==='discussion')openDiscussion(focusId);
 }catch(error){adapter.toast(mode==='playtest'?tr('Ссылка на плейтест недоступна.','This playtest link is unavailable.'):tr('Не удалось открыть команду. ','Could not open team. ')+error.message)}
}
async function changeApproval(){
 if(busy||!cloud||!publication?.canManageApproval)return;
 const current=publication,approved=!current.approval?.granted,english=root.KTUI?.locale()==='en';
 const message=approved?(english?'Grant Seal Of Approval? It will remain after team updates until you revoke it.':'Выдать Seal Of Approval? Печать сохранится после обновлений команды, пока вы её не отзовёте.'):(english?'Revoke Seal Of Approval for this team?':'Отозвать Seal Of Approval у этой команды?');
 if(!confirm(message))return;
 busy=true;busyAction='approval';status();$('#publication-approval').disabled=true;
 try{
  await cloud.connect();
  const result=await cloud.api('/api/admin/library/'+encodeURIComponent(current.id)+'/approval',{method:'PATCH',body:JSON.stringify({approved,revision:current.approval.revision,publicationRevision:current.publishedRevision})});
  current.approval=result.approval;current.project.team.sealOfApproval=result.approval.granted;
  const tileTeam=libraryTeams.find(team=>team.id===current.id);
  if(view==='library'&&$('#library-approved').checked&&!approved){offset=0;await show('library')}
  else if(tileTeam){tileTeam.approval=result.approval;const tile=$('[data-open-publication="'+current.id+'"]')?.closest('.team-tile');if(tile)tile.outerHTML=card(tileTeam)}
  if(publication===current)renderPublication();
  void cloud.connect(true).catch(error=>adapter.toast(error.message));
  adapter.toast(english?(approved?'Seal Of Approval granted.':'Seal Of Approval revoked.'):(approved?'Seal Of Approval выдан.':'Seal Of Approval отозван.'));
 }catch(error){adapter.toast(error.message)}
 finally{busy=false;busyAction='';status();if(publication===current)$('#publication-approval').disabled=false}
}
function openDiscussion(focusId=null){
 const id=publication.id;
 const hash='#/library/'+id+'/discussion'+(focusId?'?comment='+encodeURIComponent(focusId):'');
 if(location.hash!==hash)history.pushState(history.state,'',location.pathname+location.search+hash);
 void root.KTDiscussion.open($('#publication-discussion'),publication,count=>{
  if(publication?.id!==id)return;publication.commentCount=count;
  const button=$('[data-publication-section="discussion"]');if(button)button.textContent=(root.KTUI?.text('Обсуждение')||'Обсуждение')+' · '+count;
  const team=libraryTeams.find(item=>item.id===id);if(team)team.commentCount=count;
  if(view==='drafts'){const draft=cloud.state(publication.projectId);if(draft){draft.commentCount=count;renderDrafts()}return}
  const tile=$('#community-list [data-open-discussion="'+id+'"]');if(tile)tile.outerHTML=root.KTDiscussion.countButton(count,id);
 },focusId);
}
function openReviews(focusId=null){
 const id=publication.id;
 const hash='#/library/'+id+'/reviews'+(focusId?'?review='+encodeURIComponent(focusId):'');
 history.replaceState(history.state,'',location.pathname+location.search+hash);
 void root.KTReviews.open($('#publication-reviews'),publication,value=>{
  if(publication?.id!==id)return;
  publication.ratingSummary=value;
  const button=$('[data-publication-section="reviews"]');if(button)button.textContent=(root.KTUI?.text('Обзоры')||'Обзоры')+' · '+value.count;
  const team=libraryTeams.find(item=>item.id===id);if(team)team.ratingSummary=value;
  if(view==='drafts'){const draft=cloud.state(publication.projectId);if(draft){draft.ratingSummary=value;renderDrafts()}return}
  const tile=$('#community-list [data-open-reviews="'+id+'"]');if(tile)tile.outerHTML=root.KTReviews.summary(value,id);
 },focusId);
}
async function exportPublication(button){
 if(!publication)return;
 const current=publication,snapshot=structuredClone(current.project),format=button.dataset.publicationExport;
 $('#publication-export-status').textContent=format==='pdf'?'Собираю PDF…':'';
 try{
  if(format==='rosz')root.ktStudio.exportROSZ(snapshot);
  if(format==='pdf')await root.ktStudio.exportPDF(null,snapshot,button);
  if(format==='tts'){root.ktStudio.openTTS(snapshot);return}
  if(publication===current)$('#publication-export-status').textContent='Файл опубликованной команды готов.';
 }catch(error){if(publication===current)$('#publication-export-status').textContent='Не удалось экспортировать: '+error.message}
}
function shareUrl(id,playtest=false){
 return new URL('/studio#/'+(playtest?'playtest/':'library/')+encodeURIComponent(id),root.location.origin).href;
}
function showLink(url,playtest){
 const dialog=$('#team-link-dialog'),field=$('#team-link-value');
 $('#team-link-title').textContent=playtest?tr('Ссылка на плейтест','Playtest link'):tr('Ссылка на команду','Team link');
 $('#team-link-description').textContent=playtest?
  tr('По ссылке можно посмотреть и экспортировать эту версию. Участники увидят новые правки, когда вы обновите плейтест.','Anyone with the link can view and export this version. Playtesters will see new edits when you update the playtest.'):
  tr('Команда доступна всем в библиотеке.','Anyone can view this team in the library.');
 field.value=url;
 if(!dialog.open)dialog.showModal();
 field.focus();field.select();
}
async function copyLink(url){
 const playtest=url.includes('#/playtest/');
 try{
  await navigator.clipboard.writeText(url);
  if($('#team-link-dialog').open)$('#team-link-dialog').close();
  adapter.toast(playtest?tr('Ссылка на плейтест скопирована.','Playtest link copied.'):tr('Ссылка на публикацию скопирована.','Publication link copied.'));
 }catch{
  showLink(url,playtest);
  $('#team-link-description').textContent=tr('Скопируйте выделенную ссылку.','Copy the selected link.');
 }
}
function actionInfo(action,team){
 const keepTest=team?.playtestId?tr(' Ссылка и версия плейтеста сохранятся.',' The playtest link and version will stay the same.'):'';
 const keepPublic=team?.listed?tr(' Версия в библиотеке останется прежней.',' The library version will stay the same.'):'';
 switch(action){
  case 'publish': return [
   team?.listed?tr('Обновить публикацию','Update publication'):tr('Опубликовать','Publish'),
   (team?.publicationId?tr('Черновик заменит последнюю публикацию по прежнему адресу.','The draft will replace the last published version at its original address.'):
    tr('Команда появится в общей библиотеке.','The team will appear in the public library.'))+keepTest,
   tr('Команда опубликована.','Team published.')];
  case 'withdraw':return [
   tr('Снять с публикации','Unpublish'),
   tr('Команда исчезнет из библиотеки и списка команд для регистрации на турнир. Публичная ссылка перестанет работать. Черновик, оценки, обзоры, обсуждение, печать и ссылки TTS сохранятся.','The team will leave the library and new tournament registration lists. Its public link will stop working. Your draft, ratings, reviews, discussion, seal and TTS links will be kept.')+keepTest,
   tr('Команда снята с публикации.','Team unpublished.')];
  case 'restore':return [
   tr('Вернуть публикацию','Restore publication'),
   tr('По прежней публичной ссылке снова откроется последняя опубликованная версия.','The original public link will show the last published version again.')+keepTest,
   tr('Публикация восстановлена.','Publication restored.')];
  case 'contest':return [
   team.contestEntry?tr('Снять с конкурса','Leave contest'):tr('На конкурс','Enter contest'),
   tr('Изменится только отметка в библиотеке.','Only the contest label in the library will change.'),
   tr('Участие в конкурсе изменено.','Contest status updated.')];
  case 'playtest':return [
   team.playtestId?tr('Обновить плейтест','Update playtest'):tr('Создать ссылку на плейтест','Create playtest link'),
   (team.playtestId?tr('По той же ссылке участники смогут посмотреть и экспортировать текущую версию черновика.','Playtesters can view and export the current draft at the same link.'):
    tr('Все, у кого есть ссылка, смогут посмотреть и экспортировать текущую версию черновика.','Anyone with the link can view and export the current version of the draft.'))+keepPublic,
   tr('Плейтест обновлён.','Playtest updated.')];
  case 'revoke':return [
   tr('Отозвать ссылку на плейтест','Revoke playtest link'),
   tr('Ссылка на плейтест перестанет работать. Черновик сохранится.','The playtest link will stop working. Your draft will be kept.')+keepPublic,
   tr('Ссылка отозвана.','Link revoked.')];
  case 'duplicate':return [null,null,tr('Создана личная копия команды.','Private copy created.')];
 }
}
async function publicationOptions(entry,action='publish',team=entry){
 const dialog=$('#publish-options'),checkbox=$('#publish-contest-entry');
 const [title,note]=actionInfo(action,entry);
 checkbox.checked=entry?.contestEntry===true;
 $('#publication-contest').hidden=action!=='publish';
 $('#publish-options-title').textContent=title;
 const archived=action==='restore'||action==='withdraw'||action==='contest';
 const name=archived?entry.publishedName:action==='revoke'?entry.playtestName:team?.name;
 const version=archived?entry.publishedVersion:action==='revoke'?entry.playtestVersion:team?.version;
 $('#publication-target').textContent=(name||team?.name||'')+' · v. '+(version||'1.0');
 $('#publication-description').textContent=note;
 $('#confirm-publication').textContent=title;
 dialog.returnValue='';
 const closed=new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
 dialog.showModal();
 await closed;
 return dialog.returnValue==='publish'?checkbox.checked:null;
}
async function teamAction(id,action){
 if(busy||!cloud)return;
 let team=cloud.state(id);
 if(!team)return;
 if(action==='copy')return copyLink(shareUrl(team.publicationId));
 if(action==='view')return openPublication(team.publicationId);
 if(action==='copy-playtest')return copyLink(shareUrl(team.playtestId,true));
 if(action==='view-playtest')return openSnapshot('playtest',team.playtestId);
 if(action==='previous')return openSnapshot('previous',id);
 busy=true;busyAction='manage';status();
 try{
  if(team.dirty||team.saving||!team.revision){
   const saved=await cloud.save(id);
   if(saved?.recoveredFrom)throw Error(tr('Правки сохранены отдельной копией. Проверьте её перед публикацией.','Your edits were saved as a separate copy. Review it before publishing.'));
   team=cloud.state(id);
  }
  if(action==='retry')return;
  const revision=team.remoteRevision??team.revision;
  const choice=action==='duplicate'?false:await publicationOptions(team,action);
  if(choice===null)return;
  const result=await cloud.manage(id,revision,action,action==='contest'?!team.contestEntry:action==='publish'?choice:undefined);
  if(action==='playtest')showLink(shareUrl(result.playtestId,true),true);
  else adapter.toast(actionInfo(action,team)[2]);
  if(action==='duplicate'||!teamFilters().find(([key])=>key===teamFilter)[2](result)){
   teamFilter='all';
   if(action==='duplicate'){teamQuery='';$('#my-teams-search').value=''}
  }
  await cloud.connect(true);
 }catch(error){
  adapter.toast(error.status===409&&!error.quota?tr('Команда изменилась. Проверьте версию и повторите действие.','Team changed. Review its version and try again.'):error.message);
  if(error.status===409||error.status===410)await cloud.connect(true).catch(()=>{});
 }finally{busy=false;busyAction='';status()}
}
async function publish(){
 if(busy)return;
 busy=true;busyAction='publish';status();
 try{
  if(!await root.KTAccount.requireLogin('publish'))return;
  const snapshot=adapter.getData();if(!snapshot.team.name.trim())throw Error('Укажите название команды перед публикацией.');
  await cloud.connect();
  const entry=cloud.state(snapshot.team.id),updating=!!entry?.listed;
  const contestEntry=await publicationOptions(entry,'publish',snapshot.team);
  if(contestEntry===null)return;
  if(!await adapter.persist())throw Error('Не удалось подготовить команду к сохранению.');
  const result=await cloud.publish(snapshot.team.id,contestEntry);
  if(result.recoveredFrom){adapter.toast('Команда изменена в другой вкладке. Правки сохранены отдельным черновиком в аккаунте; при необходимости опубликуйте его.');return}
  adapter.toast('Команда «'+result.name+'» опубликована в библиотеке.');
  if(!updating){
   offset=0;query='';$('#library-search').value='';
   $('#library-contest').checked=false;$('#library-approved').checked=false;
   await show('library');
  }
 }catch(error){adapter.toast('Не удалось опубликовать: '+error.message)}finally{busy=false;status()}
}
async function api(url,options){
 if(cloud)return cloud.api(url,options);
 const response=await root.KTAccount.request(url,options),value=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(value.error||'Не удалось загрузить команды.');
 return value;
}
async function save(){
 if(busy)return;
 busy=true;busyAction='save';status();
 try{
  if(!await root.KTAccount.requireLogin('save'))return;
  if(!await adapter.persist())throw Error('Не удалось подготовить команду к сохранению.');
  const result=await cloud.save(adapter.getData().team.id);
  adapter.toast(result?.recoveredFrom?'Команда изменена в другой вкладке. Ваши правки сохранены отдельным черновиком в аккаунте.':'Команда сохранена в вашем аккаунте.');
 }catch(error){adapter.toast('Не удалось сохранить: '+error.message)}finally{busy=false;status()}
}
async function resume(){
 try{
  const pending=await root.KTAccount.transfer();
  if(!pending)return;
  if(!await adapter.openData(pending.project))throw Error('Не удалось перенести гостевую команду в аккаунт.');
  if(!await adapter.persist())throw Error('Не удалось подготовить перенесённую команду.');
  await cloud.save(adapter.getData().team.id);
  root.KTAccount.finishTransfer();
  if(pending.action==='publish')await publish();
  else if(pending.action==='save')await save();
  else if(pending.action==='download')await adapter.downloadJSON();
  else if(pending.action==='drafts')await show('drafts');
  else adapter.toast('Вход выполнен. Ваши правки перенесены в аккаунт.');
 }catch(error){adapter.toast(error.message)}
}
async function init(options){
 adapter=options;
 if(root.KTAccount.id&&/^https?:$/.test(root.location?.protocol||'')){
  cloud=KTCloud.create({request:root.KTAccount.request,storage:root.KTAccount.storage,journal:KTStorage.create({...root.KTAccount,databaseName:root.KTAccount.databaseName+'-pending',memoryFallback:false,journal:true}),loadProject:id=>KTStorage.load('kt-studio-cards-v6:'+id),beforeSave:async(id,key,needsAdoption)=>!needsAdoption||adapter.getData().team.id!==id||await hydratePending(id),onChange:status,onRemove:id=>adapter.removeProject(id),onRename:(id,name)=>adapter.renameProject(id,name),onRecover:async(id,project,options)=>{await adapter.recoverProject(options?.activate===false?null:id,project);adapter.toast('Команда изменена в другой вкладке. Ваши правки сохранены отдельным черновиком в аккаунте.')}});
  try{
   await cloud.connect();
   const localProjects=[];
   for(const id of adapter.localIds()){
    try{
     const saved=await KTStorage.load('kt-studio-cards-v6:'+id);if(!saved)continue;
     const project=KTModel.validate(KTModel.migrate(JSON.parse(saved))),example=root.KT_EXAMPLES?.[id];
     if(example&&JSON.stringify(project)===JSON.stringify(KTModel.validate(KTModel.migrate(example))))continue;
     localProjects.push(project);
    }catch{}
   }
   const active=adapter.getData().team.id,local=localProjects.find(project=>project.team.id===active);
   const selected=cloud.state(active)||(!local?cloud.list().find(team=>team.revision):null);
   let adopted=true;
   if(selected?.dirty)adopted=await hydratePending(selected.id);
   if(selected&&!selected.dirty){
    const remote=await cloud.api('/api/drafts/'+encodeURIComponent(selected.id));
    if(await adapter.openData(remote.project))cloud.accept(remote);
   }
   // Preserve access to local projects created before the header picker was removed.
   for(const project of localProjects)if(!cloud.state(project.team.id)&&!cloud.isDeleted(project.team.id))cloud.track(project);
   if(adopted)await cloud.flush();
  }catch(error){adapter.toast('Не удалось подключиться к хранилищу аккаунта: '+error.message);status()}
  const refresh=()=>void cloud.connect(true).then(async()=>{
   const snapshot=adapter.getData(),entry=cloud.state(snapshot.team.id);
   if(entry&&!entry.dirty&&entry.remoteRevision!==entry.revision){
    const remote=await cloud.api('/api/drafts/'+encodeURIComponent(snapshot.team.id));
    if(!cloud.state(snapshot.team.id)?.dirty&&await adapter.openData(remote.project,JSON.stringify(snapshot)))cloud.accept(remote);
   }
   await cloud.flush();
  }).catch(()=>status());
  root.addEventListener('online',refresh);root.addEventListener('focus',refresh);
  root.addEventListener('storage',()=>void cloud.syncRemoved().catch(error=>adapter.toast(error.message)));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();else void cloud.flush()});
  root.addEventListener('beforeunload',event=>{if(cloud.list().some(team=>team.dirty||team.saving)){event.preventDefault();event.returnValue=''}});
 }
 status();
 document.addEventListener('click',async event=>{
  const menu=event.target.closest('.my-team-menu');
  for(const other of document.querySelectorAll('.my-team-menu[open]'))if(other!==menu)other.open=false;
  if(event.target.closest('.companion-service-link')&&event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){
   event.preventDefault();query='';offset=0;$('#library-search').value='';void show('library');return;
  }
  const button=event.target.closest('button');if(!button)return;
  if(menu)menu.open=false;
  if(button.dataset.teamFilter){
   teamFilter=button.dataset.teamFilter;renderDrafts();
   $('#my-teams-filters [data-team-filter="'+teamFilter+'"]').focus({preventScroll:true});
  }
  if(button.dataset.teamAction)void teamAction(button.closest('[data-team-id]').dataset.teamId,button.dataset.teamAction);
  if(button.id==='publication-link'&&publication&&publication.mode!=='previous')void copyLink(shareUrl(publication.id,publication.mode==='playtest'));
  if(button.id==='close-team-link')$('#team-link-dialog').close();
  if(button.id==='copy-team-link')void copyLink($('#team-link-value').value);
  if(button.dataset.studioView){offset=0;void show(button.dataset.studioView)}
  if(button.id==='publish-team')void publish();
  if(button.id==='retry-cloud')void cloud.connect(true).then(()=>cloud.flush()).catch(error=>adapter.toast(error.message));
  if(button.id==='community-new')adapter.showCreateProject();
  if(button.id==='reload-community')void show(view);
  if(button.dataset.openDraft)void openDraft(button.dataset.openDraft);
  if(button.dataset.deleteDraft)confirmDelete(button.dataset.deleteDraft);
  if(button.dataset.deletePublication)confirmDeletePublication(button.dataset.deletePublication);
  if(button.dataset.renameDraft)void beginRename(button.dataset.renameDraft,true);
  if(button.dataset.renamePublication)void beginRename(button.dataset.renamePublication,false);
  if(button.id==='cancel-rename-project')$('#rename-project-dialog').close();
  if(button.id==='review-rename-project'){$('#rename-project-dialog').close();void show(view)}
  if(button.id==='confirm-delete-project')void deleteProject();
  if(button.id==='cancel-delete-project')$('#delete-project-dialog').close();
  if(button.id==='review-delete-project'){
   const moderation=deleteTarget?.publication;
   $('#delete-project-dialog').close();
   if(moderation&&publication?.id===deleteTarget.id){resetPublicationPanels();$('#publication-dialog').close();publication=null}
   void show(moderation?'library':'drafts');
  }
  if(button.dataset.openPublication)void openPublication(button.dataset.openPublication);
  if(button.dataset.openReviews){if(publication?.id===button.dataset.openReviews&&$('#publication-dialog').open&&publicationSection==='reviews')return;void openPublication(button.dataset.openReviews,'reviews')}
  if(button.dataset.openDiscussion)void openPublication(button.dataset.openDiscussion,'discussion');
  if(button.dataset.publicationExport)void exportPublication(button);
  if(button.id==='publication-approval')void changeApproval();
  if(button.id==='publication-dice'&&publication)root.location.href=(root.KTCompanion?.serviceUrl('dice')||'/dice')+'?team='+encodeURIComponent(publication.id);
  if(button.id==='close-publication'&&canLeavePublication())$('#publication-dialog').close();
  if(button.dataset.publicationSection&&canLeavePublication()){resetPublicationPanels();publicationSection=button.dataset.publicationSection;renderPublication();if(publicationSection==='reviews')openReviews();else if(publicationSection==='discussion')openDiscussion();else if(!publication.mode)syncViewLocation()}
  if(button.id==='library-prev'||button.id==='library-next'){offset=Math.max(0,offset+(button.id==='library-next'?32:-32));void show('library')}
 });
 let searchTimer;
 $('#my-teams-search').addEventListener('input',event=>{teamQuery=event.target.value.trim().toLowerCase();renderDrafts()});
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  const menu=$('.my-team-menu[open]');
  if(menu){menu.open=false;menu.querySelector('summary').focus()}
 });
 $('#cancel-publication').addEventListener('click',()=>$('#publish-options').close('cancel'));
 for(const selector of ['#library-contest','#library-approved']){
  $(selector).addEventListener('change',()=>{clearTimeout(searchTimer);offset=0;void show('library')});
 }
 $('#library-search').addEventListener('input',event=>{query=event.target.value;offset=0;++requestVersion;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(view==='library')void show('library')},250)});
 $('#delete-project-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault()});
 $('#rename-project-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault()});
 $('#rename-project-form').addEventListener('submit',renameProject);
 $('#publication-dialog').addEventListener('cancel',event=>{if(!canLeavePublication())event.preventDefault()});
 $('#publication-dialog').addEventListener('close',()=>{resetPublicationPanels();if(/^#\/(library|playtest)\//.test(location.hash))syncViewLocation()});
 const openLocation=async()=>{
  const requestedHash=location.hash;
  const link=/^#\/playtest\/([0-9a-f-]{36})$/.exec(requestedHash);
  const match=/^#\/library\/([0-9a-f-]{36})(?:\/(reviews|discussion))?(?:\?(.*))?$/.exec(requestedHash);
  if(!canLeavePublication()){if(publication)history.replaceState(history.state,'',location.pathname+location.search+'#/library/'+publication.id+'/'+publicationSection);return}
  resetPublicationPanels();if($('#publication-dialog').open)$('#publication-dialog').close();
  await show(match?'library':/^#\/?(editor|drafts|library)$/.exec(root.location.hash)?.[1]||'library');
  if(match||link)history.replaceState(history.state,'',location.pathname+location.search+requestedHash);
  if(link)await openSnapshot('playtest',link[1]);
  if(match)await openPublication(match[1],match[2],new URLSearchParams(match[3]||'').get(match[2]==='reviews'?'review':'comment'));
 };
 root.addEventListener('kt:locale',()=>{if(view==='drafts')renderDrafts();if(view==='library')for(const team of libraryTeams){const tile=$('#community-list [data-open-reviews="'+team.id+'"]');if(tile)tile.outerHTML=root.KTReviews.summary(team.ratingSummary,team.id)}});
 root.addEventListener('hashchange',()=>void openLocation());
 if(!new URLSearchParams(root.location.search).has('resume'))await openLocation();
 await resume();
}
root.KTCommunity={init,track,status,save,showEditor,flush:()=>cloud?.flush()};
})(typeof window!=='undefined'?window:globalThis);
