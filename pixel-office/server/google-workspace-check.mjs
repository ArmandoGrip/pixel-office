#!/usr/bin/env node
// Run locally after setup. Does not read document contents or change any file.
import { createWorkspace, WorkspaceError } from "./google-workspace.mjs";
try {
  const result=await createWorkspace().check();
  if(!result.length){console.log("Нет разрешённых файлов: заполните files в config.json.");process.exitCode=1;}
  for(const item of result)console.log(item.alias+": "+(item.readable?"доступ на чтение подтверждён":item.error));
  if(result.some(item=>!item.readable))process.exitCode=1;
  else if(result.length)console.log("Запись не проверялась. Для неё используйте отдельный тестовый файл.");
}catch(e){console.error(e instanceof WorkspaceError?e.message:"Не удалось проверить Google Workspace.");process.exitCode=1;}
