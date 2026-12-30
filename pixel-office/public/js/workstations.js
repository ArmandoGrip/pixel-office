/* The role, not the employee's name or shirt colour, chooses the equipment.
   Every variant shares the original desk footprint and bottom anchor. */
"use strict";
const Workstations=(()=>{
  const profiles=Object.freeze({
    secretary:{label:"Секретарь · календарь и записи",pattern:/секретар|secretary|assistant|ассистент|office manager/i},
    archivist:{label:"Архивариус · картотека и документы",pattern:/архивариус|архивист|делопроизвод|records manager|archivist/i},
    manager:{label:"Руководитель · канбан и планирование",pattern:/руководител|менеджер проект|проджект|продакт|project manager|product manager|team lead|tech lead|техлид|\bpm\b|\bpo\b|\blead\b|директор|\bceo\b|\bcto\b|scrum/i},
    architect:{label:"Архитектор · схема и чертежи",pattern:/архитект|architect|system design/i},
    aml:{label:"AML · проверка операций и рисков",pattern:/\baml\b|амл|\bkyc\b|антифрод|antifraud|финмониторинг|финансовый мониторинг|антиотмыв|compliance|комплаенс/i},
    security:{label:"Cyber Security · аудит и щит",pattern:/security|кибер|безопасност/i},
    devops:{label:"DevOps · серверы и мониторинг",pattern:/dev\s*-?ops|девопс|\bsre\b|релиз|release|infrastructure|инфраструктур/i},
    sysadmin:{label:"Сисадмин · сеть и оборудование",pattern:/sys\s*admin|system admin|системн.*админ|сисадмин|network|сетев.*админ/i},
    qa:{label:"QA · тесты и чек-лист",pattern:/\bqa\b|тестиров|tester|quality assurance|quality engineer|контрол.*качест/i},
    accounting:{label:"Бухгалтер · калькулятор и сверки",pattern:/бухгалтер|accountant|accounting|финанс|finance|казначе|treasury|платеж|платёж|payment|reconcil/i},
    analyst:{label:"Аналитик · графики и расчёты",pattern:/аналити|analyst|analytics|research|исследоват|data scient|data engineer|\bbi\b/i},
    design:{label:"Дизайнер · планшет и палитра",pattern:/дизайн|designer|\bux\b|\bui\b|figma|иллюстратор|illustrat/i},
    marketing:{label:"Маркетолог · реклама и кампании",pattern:/маркет|marketing|реклам|traffic|трафик|таргет|\bads\b|growth|seo|\bpr\b/i},
    content:{label:"Контент · редактор и микрофон",pattern:/контент|content|\bsmm\b|копирайт|copywrit|редактор|editor|writer|текстов/i},
    support:{label:"Support · чаты и гарнитура",pattern:/саппорт|support|поддержк|customer service|helpdesk|оператор/i},
    legal:{label:"Юрист · договоры и весы",pattern:/юрист|legal|lawyer|правов|адвокат/i},
    hr:{label:"HR · команда и собеседования",pattern:/\bhr\b|рекрутер|recruit|персонал|кадров/i},
    developer:{label:"Разработчик · код и ноутбук",pattern:/разработ|developer|programmer|программист|инженер программ|software|backend|frontend|back-end|front-end|full.?stack|\bdev\b|кодер/i},
    general:{label:"Исполнитель · рабочие записи",pattern:null},
  });
  const kinds=Object.keys(profiles);
  function kind(person){
    if(!person)return null;
    if(person.projectLead)return "manager";
    // Temporary workers use explicit role or a descriptive task name as a hint.
    const role=String(person.role||(!person.staff?person.name:"")||"").normalize("NFKC");
    for(const key of kinds)if(profiles[key].pattern?.test(role))return key;
    return "general";
  }
  function sprite(person){const k=kind(person);return k?"desk_"+k:"desk";}
  function asset(person){const k=kind(person);return "/assets/"+(k?"desk-"+k+".svg":"desk.svg");}
  function label(person){const k=kind(person);return k?profiles[k].label:"Свободный стол";}
  function draw(ctx,person,x,y){
    const name=sprite(person);
    // Keep an ordinary desk if one SVG failed to load.
    SPRITES.draw(ctx,typeof SPRITES.get==="function"&&!SPRITES.get(name)?"desk":name,x,y);
  }
  // Exact clipboard bounds from the original 448×280 SVG, transformed using
  // the same 165px bottom-anchored desk sprite. The desk remains reachable
  // even when a user has removed/renamed the default PM or archivist.
  const MANAGEMENT = [
    {id:"projects",personId:"st-pm",role:/project manager|менеджер проект|проджект|\bpm\b/i,slot:2,box:[20,71,95,64],sprite:"manager",caption:"Проекты",title:"Проекты · создать комнату"},
    {id:"team",personId:"st-archivist",role:/архивариус|архивист|делопроизвод|records manager|archivist/i,slot:null,box:[335,70,89,65],sprite:"archivist",caption:"Команда",title:"Команда · управление сотрудниками"},
  ];
  function managementTargets(workers) {
    const all=[...workers].filter(w=>w.staff&&w.desk&&LAYOUT.staffDesks.includes(w.desk)&&!w.desk.section);
    const k=165/448;
    return MANAGEMENT.map(a=>{
      const w=all.find(w=>w.id===a.personId&&a.role.test(w.role||""))||all.find(w=>a.role.test(w.role||""));
      const d=w?.desk||(a.slot===null?LAYOUT.staffDesks.find(d=>d.roleSlot==="archivist"):(LAYOUT.staffDesks.find(d=>d.roleSlot==="pm")||LAYOUT.staffDesks[a.slot]));
      const [x,y,width,height]=a.box;
      return {...a,desk:d,x:d.x-82.5+x*k,y:d.y-280*k+y*k,w:width*k,h:height*k,
        fallback:!w||kind(w)!==a.sprite};
    });
  }
  function managementHit(workers,x,y) {
    return managementTargets(workers).find(r=>x>=r.x-4&&x<=r.x+r.w+4&&y>=r.y-4&&y<=r.y+r.h+4)||null;
  }
  function drawManagement(ctx,workers,hover=null) {
    for(const a of managementTargets(workers)){
      const {x,y,w,h}=a;ctx.save();
      if(a.fallback){
        ctx.fillStyle="#a7694a";ctx.beginPath();ctx.roundRect(x,y,w,h,3);ctx.fill();
        ctx.fillStyle="#fff6df";ctx.fillRect(x+3,y+3,w-6,h-6);
        ctx.fillStyle="#8590a1";ctx.fillRect(x+w*.29,y-1,w*.42,4);
        for(let i=0;i<3;i++){const yy=y+9+i*5;ctx.strokeStyle="#619f7c";ctx.lineWidth=1.5;
          ctx.beginPath();ctx.moveTo(x+6,yy);ctx.lineTo(x+9,yy+2);ctx.lineTo(x+13,yy-3);ctx.stroke();
          ctx.strokeStyle="#c3b4a1";ctx.beginPath();ctx.moveTo(x+16,yy);ctx.lineTo(x+w-4,yy);ctx.stroke();}
      }
      if(hover===a.id){ctx.strokeStyle="#f0bd4a";ctx.lineWidth=3;ctx.beginPath();ctx.roundRect(x-3,y-3,w+6,h+6,5);ctx.stroke();
        Scene.sign(ctx,x+w/2,y-17,a.caption,160);}
      ctx.restore();
    }
  }
  return Object.freeze({kinds:Object.freeze(kinds),kind,sprite,asset,label,draw,managementTargets,managementHit,drawManagement});
})();
