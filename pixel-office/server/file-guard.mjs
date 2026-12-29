/** PreToolUse hook for the restricted file tools in every office-run task. */
import { fileCallAllowed } from "./secret-policy.mjs";
try{
  let body="";
  for await(const chunk of process.stdin){body+=chunk;if(body.length>1024*1024)throw Error();}
  if(fileCallAllowed(JSON.parse(process.argv[2]),JSON.parse(body)))process.exit(0);
}catch{}
console.error("Доступ к файлу или широкому поиску запрещён политикой безопасности. Используйте разрешённые файлы или более узкую папку; не пытайтесь обойти ограничение.");
process.exit(2);
