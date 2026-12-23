import { app } from "../../scripts/app.js";

const url = new URL("./index.html", import.meta.url);
url.searchParams.set('v',Date.now().toString(36));
let panel;
function launch() {
  if (!panel?.isConnected) {
    panel = document.createElement("dialog");
    panel.id = "comfy-local-generation-studio";
    panel.setAttribute("aria-label","Generation Studio");
    panel.style.cssText = "position:fixed;inset:0;margin:0;max-height:100dvh;max-width:100vw;width:100vw;height:100dvh;background:#0c0d0f;border:0;padding:0;color:white;overflow:hidden";
    const frame = document.createElement("iframe");
    frame.src = url.href;
    frame.allowFullscreen = true;
    frame.title = "Image and video Studio";
    frame.style.cssText = "display:block;width:100%;height:100%;border:0";
    panel.append(frame);
    document.body.append(panel);
    window.addEventListener("message", e=>{
      if (e.origin!==location.origin || e.source!==frame.contentWindow) return;
      if(e.data==="local-studio:close") panel.close();
      if(e.data==="local-studio:open" && !panel.open) panel.showModal();
    });
    panel.addEventListener("close",()=>frame.contentWindow.postMessage("local-studio:pause",location.origin));
  }
  if (!panel.open) panel.showModal();
  return true;
}
if (!globalThis.__localGenerationStudioInstalled) {
  globalThis.__localGenerationStudioInstalled=true;
  app.registerExtension({
    name:"Local.GenerationStudio",
    commands:[{id:"local.studio.open",label:"Open Generation Studio",function:launch}],
    menuCommands:[{path:["View"],commands:["local.studio.open"]}],
    actionBarButtons:[{icon:"mdi mdi-movie-open-outline",label:"Studio",tooltip:"Open Generation Studio",onClick:launch}],
    setup() {
      app.extensionManager?.registerSidebarTab?.({
        id:"local-generation-studio",type:"custom",icon:"mdi mdi-movie-open-outline",
        title:"Studio",tooltip:"Open Generation Studio",onToggle:launch,
        render(el){
          const button=document.createElement("button");
          button.textContent="Open Generation Studio";
          button.style.cssText="margin:16px;padding:12px 20px;border-radius:9px;border:0;background:#d4ff59;color:#101405;cursor:pointer";
          button.onclick=launch;el.replaceChildren(button);
        }
      });
    }
  });
}
