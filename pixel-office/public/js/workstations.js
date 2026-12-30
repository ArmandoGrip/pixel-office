/* The role, not the employee's name or shirt colour, chooses the equipment.
   Every variant shares the original desk footprint and bottom anchor. */
"use strict";
const Workstations=(()=>{
  const profiles=Object.freeze({
    secretary:{label:"Секретарь · календарь и записи",pattern:/секретар|secretary|assistant|ассистент|office manager/i},
    archivist:{label:"Архивариус · картотека и документы",pattern:/архивариус|архивист|делопроизвод|records manager|archivist/i},
    manager:{label:"Руководитель · канбан и планирование",pattern:/руководител|менеджер проект|продакт|project manager|product manager|team lead|tech lead|техлид|\bpm\b|\bpo\b|\blead\b|директор|\bceo\b|\bcto\b|scrum/i},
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
  return Object.freeze({kinds:Object.freeze(kinds),kind,sprite,asset,label,draw});
})();
