import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import * as XLSX from "xlsx";
import "./mgcrm.css";
import type { ButtonHTMLAttributes, InputHTMLAttributes } from "react";
import { toast } from "sonner";
import { CrmApiError, getCrmWorkspace, saveCrmWorkspace } from "./crmApi";
import {
  BarChart3, Bell, CalendarClock, Check, ChevronDown, ClipboardList, Copy,
  Filter, LayoutDashboard, MessageCircle, MoreHorizontal, Package, Pencil, Phone, Plus, Search,
  Settings2, Store, Trash2, UsersRound, UserPlus, X, Upload, Download, ArrowUpLeft, MapPin,
} from "lucide-react";

// 03-P role clarity (server-enforced in src/crmRoutes.ts):
// - قراءة CRM: ADMIN, EMPLOYEE, SUPERVISOR, SUPPORT, SALES_REP
// - تعديل بيانات التجار/المتابعة: نفس الأدوار (بدون كسر القائم)
// - تعديل/إضافة/إخفاء العروض والأسعار والخصم: ADMIN, EMPLOYEE, SUPERVISOR فقط
const OFFER_MANAGE_ROLES = ["ADMIN","EMPLOYEE","SUPERVISOR"] as const;
const canManageOffers = (): boolean => {
  try { const r = JSON.parse(localStorage.getItem("mg_current_user") || "null")?.role; return (OFFER_MANAGE_ROLES as readonly string[]).includes(String(r || "")); } catch { return false; }
};
type CRMButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "size"> & { variant?: "default" | "outline"; size?: "default" | "sm" };
function Button({ className = "", variant = "default", size = "default", ...props }: CRMButtonProps) {
  return <button className={["mgcrm-button", variant === "outline" && "outline", size === "sm" && "sm", className].filter(Boolean).join(" ")} {...props} />;
}
function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={["mgcrm-input", props.className].filter(Boolean).join(" ")} />;
}

type Status = "جديد" | "تم الاتصال" | "مهتم" | "متابعة" | "تم التعاقد/طلب عرض" | "غير مهتم";
type Merchant = { id:number; company:string; contact:string; phone:string; phones:string[]; governorate:string; area?:string; address:string; status:Status; last:string; next:string; interest:string; notes:string; history:{date:string; result:string; note:string}[] };
type Offer = { id:number; name:string; original:number; discount:number; final:number; quantity:string; notes:string; active:boolean };
type RegionMap = Record<string,string[]>;
type CrmWorkspace = { merchants:Merchant[]; offers:Offer[]; regions:RegionMap };


const statusClass: Record<Status,string> = {"جديد":"new","تم الاتصال":"contacted","مهتم":"interested","متابعة":"follow","تم التعاقد/طلب عرض":"won","غير مهتم":"cold"};
const validStatuses = new Set<Status>(Object.keys(statusClass) as Status[]);
const statuses: (Status|"الكل")[] = ["الكل","جديد","تم الاتصال","مهتم","متابعة","تم التعاقد/طلب عرض","غير مهتم"];
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; })();
function money(n:number){ return new Intl.NumberFormat("ar-EG",{maximumFractionDigits:2}).format(Number.isFinite(n)?n:0) + " ج.م"; }
function readStored<T>(key:string,fallback:T):T{try{const raw=localStorage.getItem(key);if(!raw)return fallback;const value=JSON.parse(raw);return value===null?fallback:value as T;}catch{return fallback;}}
function safeStr(value:unknown,fallback=""):string{return typeof value==="string"?value:fallback;}
function safeNum(value:unknown,fallback=0):number{const num=Number(value);return Number.isFinite(num)?num:fallback;}
function ensurePositiveIntId(rawId:unknown,fallback:number):number{const n=Math.floor(safeNum(rawId,fallback));return Number.isSafeInteger(n)&&n>=1?n:fallback;}
function sanitizeMerchants(saved:unknown): Merchant[]{
  if(!Array.isArray(saved))return [];
  const usedIds=new Set<number>();
  let seq=Date.now();
  return saved
    .filter((m):m is Record<string,unknown>=>!!m&&typeof m==="object"&&!Array.isArray(m))
    .map((m,idx)=>{
      let id=ensurePositiveIntId(m.id,seq+idx);
      while(usedIds.has(id))id=++seq;
      usedIds.add(id);
      const rawPhones=Array.isArray(m.phones)?m.phones.map((p)=>safeStr(p).trim()).filter(Boolean):[];
      const phone=safeStr(m.phone).trim()||rawPhones[0]||"غير مسجل";
      const phones=rawPhones.length?rawPhones:[phone];
      return {
        id,
        company:safeStr(m.company,"تاجر بدون اسم").trim()||"تاجر بدون اسم",
        contact:safeStr(m.contact).trim(),
        phone,
        phones,
        governorate:safeStr(m.governorate).trim(),
        area:safeStr(m.area).trim(),
        address:safeStr(m.address).trim(),
        status:validStatuses.has(m.status as Status)?(m.status as Status):"جديد",
        last:safeStr(m.last,"—").trim()||"—",
        next:safeStr(m.next,"—").trim()||"—",
        interest:safeStr(m.interest).trim(),
        notes:safeStr(m.notes).trim(),
        history:Array.isArray(m.history)
          ?m.history
              .filter((h):h is Record<string,unknown>=>!!h&&typeof h==="object"&&!Array.isArray(h))
              .map((h)=>({date:safeStr(h.date,"—").trim()||"—",result:safeStr(h.result,"—").trim()||"—",note:safeStr(h.note).trim()}))
          :[],
      };
    });
}
function sanitizeRegions(saved:unknown,merchants:Merchant[]): RegionMap{
  if(saved&&typeof saved==="object"&&!Array.isArray(saved)){
    const out:RegionMap={};
    for(const [governorate,areas] of Object.entries(saved as Record<string,unknown>)){
      const cleanGov=governorate.trim();
      if(!cleanGov)continue;
      out[cleanGov]=Array.isArray(areas)?Array.from(new Set(areas.map((a)=>safeStr(a).trim()).filter(Boolean))):[];
    }
    return out;
  }
  return merchants.reduce<RegionMap>((map,m)=>{const governorate=m.governorate.trim();const area=(m.area||"").trim();if(governorate)map[governorate]=Array.from(new Set([...(map[governorate]||[]),...(area?[area]:[])]));return map;},{});
}
function sanitizeOffers(saved:unknown): Offer[]{
  if(!Array.isArray(saved))return [];
  const usedIds=new Set<number>();
  let seq=Date.now();
  return saved
    .filter((o):o is Record<string,unknown>=>!!o&&typeof o==="object"&&!Array.isArray(o))
    .map((o,idx)=>{
      let id=ensurePositiveIntId(o.id,seq+idx);
      while(usedIds.has(id))id=++seq;
      usedIds.add(id);
      return {
        id,
        name:safeStr(o.name,"عرض بدون اسم").trim()||"عرض بدون اسم",
        original:Math.max(0,safeNum(o.original,0)),
        discount:Math.min(100,Math.max(0,safeNum(o.discount,0))),
        final:Math.max(0,safeNum(o.final,0)),
        quantity:safeStr(o.quantity).trim(),
        notes:safeStr(o.notes).trim(),
        active:typeof o.active==="boolean"?o.active:true,
      };
    });
}
function sanitizeWorkspace(raw:unknown):CrmWorkspace{
  const obj=raw&&typeof raw==="object"&&!Array.isArray(raw)?(raw as Record<string,unknown>):{};
  const merchants=sanitizeMerchants(obj.merchants);
  return{merchants,regions:sanitizeRegions(obj.regions,merchants),offers:sanitizeOffers(obj.offers)};
}
type ParsedBackup = { workspace:CrmWorkspace; exportedAt?:string };
function parseCrmBackupText(rawText:string): ParsedBackup{
  let parsed:unknown;
  try{
    parsed=JSON.parse(rawText);
  }catch{
    throw new Error("الملف المختار ليس بصيغة JSON صالحة");
  }
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)){
    throw new Error("بنية ملف النسخة الاحتياطية غير صالحة");
  }
  const root=parsed as Record<string,unknown>;
  const candidate=root.workspace&&typeof root.workspace==="object"&&!Array.isArray(root.workspace)
    ?(root.workspace as Record<string,unknown>)
    :root;
  const hasAnySection=Array.isArray(candidate.merchants)||Array.isArray(candidate.offers)||(candidate.regions&&typeof candidate.regions==="object"&&!Array.isArray(candidate.regions));
  if(!hasAnySection){
    throw new Error("هذا الملف لا يحتوي على بيانات تجار أو مناطق أو عروض صالحة");
  }
  return{
    workspace:sanitizeWorkspace(candidate),
    exportedAt:typeof root.exportedAt==="string"?root.exportedAt:undefined,
  };
}
function mergeWorkspaces(current:CrmWorkspace,incoming:CrmWorkspace): CrmWorkspace{
  const mergedRegions:RegionMap={...current.regions};
  for(const [gov,areas] of Object.entries(incoming.regions)){
    mergedRegions[gov]=Array.from(new Set([...(mergedRegions[gov]||[]),...areas]));
  }
  const merchantIds=new Set(current.merchants.map((m)=>m.id));
  const merchantPhones=new Set(current.merchants.map((m)=>m.phone.replace(/\s+/g,"")).filter((p)=>p&&p!=="غير مسجل"));
  let nextId=Date.now();
  const addedMerchants=incoming.merchants
    .filter((m)=>{
      const normPhone=m.phone.replace(/\s+/g,"");
      return !merchantIds.has(m.id)&&(!normPhone||normPhone==="غير مسجل"||!merchantPhones.has(normPhone));
    })
    .map((m)=>{
      let id=m.id;
      while(merchantIds.has(id))id=++nextId;
      merchantIds.add(id);
      return {...m,id};
    });
  const offerIds=new Set(current.offers.map((o)=>o.id));
  const offerNames=new Set(current.offers.map((o)=>o.name.trim().toLowerCase()));
  const addedOffers=incoming.offers
    .filter((o)=>!offerIds.has(o.id)&&!offerNames.has(o.name.trim().toLowerCase()))
    .map((o)=>{
      let id=o.id;
      while(offerIds.has(id))id=++nextId;
      offerIds.add(id);
      return {...o,id};
    });
  return{
    merchants:[...current.merchants,...addedMerchants],
    regions:mergedRegions,
    offers:[...current.offers,...addedOffers],
  };
}
function escapeCsvCell(value:string){
  const text=String(value??"");
  return /[",\n\r]/.test(text)?`"${text.replace(/"/g,'""')}"`:text;
}
function exportWhatsAppContactsCsv(merchants:Merchant[],selection?:{governorate:string;area?:string}){
  const scoped=merchants.filter((m)=>{
    if(!selection?.governorate||selection.governorate==="الكل") return true;
    if(m.governorate!==selection.governorate) return false;
    if(selection.area && m.area!==selection.area) return false;
    return true;
  });
  const rows:(string[])[]=[["الاسم","رقم الهاتف"]];
  scoped.forEach((m)=>{
    const name=(m.contact||m.company||"").trim()||"بدون اسم";
    const phones=getMerchantPhones(m);
    if(!phones.length) return;
    phones.forEach((phone)=>rows.push([name,phone]));
  });
  if(rows.length===1){
    toast.error("لا توجد أرقام هواتف متاحة للتصدير لهذا الاختيار");
    return;
  }
  const suffix = selection?.governorate && selection.governorate!=="الكل"
    ? `-${selection.governorate}${selection.area?`-${selection.area}`:""}`
    : "-كل-البيانات";
  const csv="\uFEFF"+rows.map((row)=>row.map((cell)=>escapeCsvCell(cell)).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"});
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=`MG-CRM-WhatsApp-Contacts${suffix}-${today}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast.success(`تم تنزيل ملف واتساب CSV (${rows.length-1} رقم)`);
}
function downloadWorkspaceBackup(workspace:CrmWorkspace){
  const payload={app:"MG-Group-CRM",version:1,exportedAt:new Date().toISOString(),workspace};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=`MG-Group-CRM-Backup-${today}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast.success(`تم تنزيل النسخة الاحتياطية (${workspace.merchants.length} تاجر · ${workspace.offers.length} عرض)`);
}
function loadMerchants(): Merchant[]{
  return sanitizeMerchants(readStored<unknown>("mg-merchants",[]));
}
function loadRegions(merchants:Merchant[]=loadMerchants()): RegionMap{
  return sanitizeRegions(readStored<unknown>("mg-regions",null),merchants);
}
function loadCachedWorkspace():CrmWorkspace{const merchants=loadMerchants();return{merchants,regions:loadRegions(merchants),offers:sanitizeOffers(readStored<unknown>("mg-offers",[]))};}
function cacheWorkspace(workspace:CrmWorkspace){try{localStorage.setItem("mg-merchants",JSON.stringify(workspace.merchants));localStorage.setItem("mg-regions",JSON.stringify(workspace.regions));localStorage.setItem("mg-offers",JSON.stringify(workspace.offers));}catch(error){console.warn("CRM browser cache could not be updated:",error);}}
function hasCachedData(workspace:CrmWorkspace){return workspace.merchants.length>0||workspace.offers.length>0||Object.keys(workspace.regions).length>0;}
function callDateLabel(){return new Intl.DateTimeFormat("ar-EG",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}).format(new Date());}
function buildExcelSheet(
  rows: (string | number)[][],
  options?: { minWidths?: number[]; mergeTitleCols?: number; headerRowIndex?: number; textCols?: number[] }
){
  const sheet=XLSX.utils.aoa_to_sheet(rows);
  const colCount=rows.reduce((max,row)=>Math.max(max,row.length),0);
  const textColSet=new Set(options?.textCols||[]);
  const widths=Array.from({length:colCount},(_,colIdx)=>{
    let maxLen=options?.minWidths?.[colIdx]??12;
    rows.forEach((row,rowIdx)=>{
      if(options?.mergeTitleCols&&rowIdx===0)return;
      const cellVal=row[colIdx];
      if(cellVal===undefined||cellVal===null)return;
      const str=String(cellVal);
      const longestLine=str.split(/\r?\n/).reduce((m,line)=>Math.max(m,line.length),0);
      maxLen=Math.max(maxLen,Math.min(longestLine+5,55));
    });
    return {wch:maxLen};
  });
  sheet["!cols"]=widths;
  sheet["!views"]=[{rightToLeft:true}];
  if(options?.mergeTitleCols&&options.mergeTitleCols>1){
    sheet["!merges"]=[{s:{r:0,c:0},e:{r:0,c:options.mergeTitleCols-1}}];
  }
  if(typeof options?.headerRowIndex==="number"&&rows.length>options.headerRowIndex&&colCount>0){
    const start=XLSX.utils.encode_cell({r:options.headerRowIndex,c:0});
    const end=XLSX.utils.encode_cell({r:rows.length-1,c:colCount-1});
    sheet["!autofilter"]={ref:`${start}:${end}`};
  }
  sheet["!rows"]=rows.map((_,idx)=>({hpt:idx===0?26:idx===options?.headerRowIndex?24:20}));
  if(textColSet.size){
    const startRow=typeof options?.headerRowIndex==="number"?options.headerRowIndex+1:0;
    for(let r=startRow;r<rows.length;r++){
      textColSet.forEach((c)=>{
        const ref=XLSX.utils.encode_cell({r,c});
        const cell=sheet[ref];
        if(cell&&cell.v!==undefined&&cell.v!=="—"){
          cell.t="s";
          cell.v=String(cell.v);
          cell.z="@";
        }
      });
    }
  }
  return sheet;
  }

function getMerchantPhones(m:Pick<Merchant,"phone"|"phones">): string[]{
  return Array.from(new Set([...(Array.isArray(m.phones)?m.phones:[]),m.phone].map((p)=>p.trim()).filter((p)=>p&&p!=="غير مسجل")));
}
function parseCsvRow(line:string):string[]{
  const fields:string[]=[];let value="";let quoted=false;
  for(let i=0;i<line.length;i++){
    const char=line[i];
    if(char==='"'&&quoted&&line[i+1]==='"'){value+='"';i++;}
    else if(char==='"')quoted=!quoted;
    else if(char===","&&!quoted){fields.push(value.trim());value="";}
    else value+=char;
  }
  fields.push(value.trim());
  return fields;
}
function exportRegionWorkbook(merchants:Merchant[],offers:Offer[],regions:RegionMap,selection?:{governorate:string;area?:string}){
  const workbook=XLSX.utils.book_new();
  workbook.Workbook={Views:[{RTL:true}]};
  const groups=new Map<string,Merchant[]>();
  if(selection?.governorate&&selection.governorate!=="الكل"){
    const scoped=merchants.filter(m=>m.governorate===selection.governorate&&(!selection.area||m.area===selection.area));
    groups.set(`${selection.governorate}${selection.area?` — ${selection.area}`:""}`,scoped);
  }else{
    Object.entries(regions).forEach(([governorate,areas])=>{if(areas.length)areas.forEach(area=>groups.set(`${governorate} — ${area}`,[]));else groups.set(governorate,[]);});
    merchants.forEach(m=>{const key=`${m.governorate||"بدون محافظة"}${m.area?` — ${m.area}`:""}`;groups.set(key,[...(groups.get(key)||[]),m]);});
  }
  const used=new Set<string>();
  const safeSheetName=(raw:string)=>{let base=raw.replace(/[\\/*?:\[\]]/g,"-").slice(0,31)||"منطقة";let name=base;let n=2;while(used.has(name)){const suffix=`-${n++}`;name=`${base.slice(0,31-suffix.length)}${suffix}`;}used.add(name);return name;};
  const summary: (string|number)[][]=[["الشيت / المنطقة","المحافظة","عدد التجار","عدد المكالمات"]];
  const allCallRows: (string|number)[][]=[];
  Array.from(groups.entries()).sort(([a],[b])=>a.localeCompare(b,"ar")).forEach(([group,rows])=>{
    const calls=rows.flatMap(m=>m.history.map(h=>({company:m.company,phones:getMerchantPhones(m).join(" | ")||"—",governorate:m.governorate||"—",area:m.area||"—",next:m.next||"—",...h})));
    summary.push([group,rows[0]?.governorate||"—",rows.length,calls.length]);
    calls.forEach(c=>allCallRows.push([c.company,c.phones,c.governorate,c.area,c.date,c.result,c.note||"—",c.next]));
    const headers=["الشركة/المحل","المسؤول","الهاتف الأساسي","الهاتف الثاني","الهاتف الثالث","أرقام أخرى","المحافظة","المنطقة","العنوان","الحالة","آخر تواصل","المتابعة القادمة","المنتجات المهتم بها","ملاحظات"];
    const sheetRows:(string|number)[][]=[[ `MG Group — ${group}` ],headers];
    rows.forEach(m=>{
      const phones=getMerchantPhones(m);
      const extraPhones=phones.slice(3).join(" | ")||"—";
      sheetRows.push([
        m.company||"—",
        m.contact||"—",
        phones[0]||"—",
        phones[1]||"—",
        phones[2]||"—",
        extraPhones,
        m.governorate||"—",
        m.area||"—",
        m.address||"—",
        m.status||"—",
        m.last||"—",
        m.next||"—",
        m.interest||"—",
        m.notes||"—",
      ]);
    });
    if(!rows.length){
      sheetRows.push(["لا يوجد تجار مسجلون في هذه المنطقة بعد","—","—","—","—","—","—","—","—","—","—","—","—","—"]);
    }
    const sheet=buildExcelSheet(sheetRows,{
      minWidths:[22,16,15,15,15,16,14,16,28,16,16,15,22,26],
      mergeTitleCols:headers.length,
      headerRowIndex:1,
      textCols:[2,3,4,5],
    });
    XLSX.utils.book_append_sheet(workbook,sheet,safeSheetName(group));
  });
  if(allCallRows.length){
    const callHeaders=["التاجر","أرقام التاجر","المحافظة","المنطقة","تاريخ المكالمة","النتيجة","رد/ملاحظات التاجر","المتابعة القادمة"];
    const callsSheet=buildExcelSheet([["سجل المكالمات والردود — MG Group"],callHeaders,...allCallRows],{
      minWidths:[24,25,16,18,20,18,36,18],
      mergeTitleCols:callHeaders.length,
      headerRowIndex:1,
      textCols:[1],
    });
    XLSX.utils.book_append_sheet(workbook,callsSheet,safeSheetName("سجل المكالمات"));
  }
  const summaryRows:(string|number)[][]=[
    ["تقرير MG Group حسب المناطق"],
    ["تاريخ التصدير",new Date().toLocaleString("ar-EG")],
    ["التصدير المحدد",selection?.governorate&&selection.governorate!=="الكل"?`${selection.governorate}${selection.area?` — ${selection.area}`:""}`:"كل المناطق"],
    [],
    ...summary,
  ];
  const activeOffers=offers.filter(o=>o.active);
  if(activeOffers.length){
    summaryRows.push([],["العروض النشطة"],["اسم العرض","السعر النهائي","الكمية","الشروط"]);
    activeOffers.forEach(o=>summaryRows.push([o.name,o.final,o.quantity||"—",o.notes||"—"]));
  }
  const summarySheet=buildExcelSheet(summaryRows,{minWidths:[28,18,14,22],mergeTitleCols:4});
  XLSX.utils.book_append_sheet(workbook,summarySheet,safeSheetName("ملخص المناطق"));
  if (!groups.size){const empty=buildExcelSheet([["لا توجد بيانات تجار بعد"]],{minWidths:[30]});XLSX.utils.book_append_sheet(workbook,empty,"بدون بيانات");}
  const date=new Date().toISOString().slice(0,10);XLSX.writeFile(workbook,`MG-Group-CRM-${date}.xlsx`);toast.success(`تم تنزيل ملف Excel بعدد ${Math.max(groups.size,1)} شيت`);
}

export default function Home(){
  const [workspace,setWorkspace] = useState<CrmWorkspace>(loadCachedWorkspace);
  const workspaceRef=useRef(workspace); const revisionRef=useRef(0); const saveQueueRef=useRef<Promise<void>>(Promise.resolve());
  const [databaseStatus,setDatabaseStatus]=useState<"loading"|"synced"|"saving"|"offline">("loading");
  const {merchants,regions,offers}=workspace;
  const [section,setSection] = useState("dashboard"); const [query,setQuery]=useState(""); const [gov,setGov]=useState("الكل"); const [status,setStatus]=useState<Status|"الكل">("الكل");
  const [sort,setSort]=useState("next"); const [selected,setSelected]=useState<Merchant|null>(null); const [editingMerchant,setEditingMerchant]=useState<Merchant|null>(null); const [editingOffer,setEditingOffer]=useState<Offer|null>(null); const [modal,setModal]=useState<"merchant"|"call"|"whatsapp"|"offer"|"import"|"backup"|null>(null); const [exportDialog,setExportDialog]=useState<"excel"|"whatsapp"|null>(null); const [exportGov,setExportGov]=useState("الكل"); const [exportArea,setExportArea]=useState("الكل"); const [,setToastCopied]=useState(false);
  useEffect(()=>{let active=true;const hydrate=async()=>{try{let remote=await getCrmWorkspace<CrmWorkspace>();if(!active)return;if(remote.revision===0){const cached=loadCachedWorkspace();if(hasCachedData(cached)){workspaceRef.current=cached;setWorkspace(cached);try{remote=await saveCrmWorkspace(cached,0);if(!active)return;toast.success("تم نقل بيانات CRM السابقة من المتصفح إلى PostgreSQL");}catch(error){if(!(error instanceof CrmApiError&&error.status===409))throw error;remote=await getCrmWorkspace<CrmWorkspace>();if(!active)return;}}}revisionRef.current=remote.revision;const cleanRemote=sanitizeWorkspace(remote.workspace);workspaceRef.current=cleanRemote;setWorkspace(cleanRemote);cacheWorkspace(cleanRemote);setDatabaseStatus("synced");}catch(error){if(!active)return;console.error("CRM database synchronization failed:",error);setDatabaseStatus("offline");toast.error("تعذر الاتصال بقاعدة CRM؛ أي تعديل جديد سيبقى مؤقتاً في هذا المتصفح حتى عودة الاتصال.");}};void hydrate();return()=>{active=false;};},[]);
  const commitWorkspace=(update:(current:CrmWorkspace)=>CrmWorkspace)=>{const next=update(workspaceRef.current);workspaceRef.current=next;setWorkspace(next);cacheWorkspace(next);setDatabaseStatus("saving");saveQueueRef.current=saveQueueRef.current.then(async()=>{const saved=await saveCrmWorkspace(next,revisionRef.current);revisionRef.current=saved.revision;setDatabaseStatus("synced");}).catch((error)=>{setDatabaseStatus("offline");console.error("CRM database save failed:",error);if(error instanceof CrmApiError&&error.status===409)toast.error("تغيرت بيانات CRM من جلسة أخرى؛ أعد تحميل القسم قبل متابعة الحفظ.");else toast.error("لم يتم تأكيد حفظ CRM في PostgreSQL؛ النسخة الحالية محفوظة محلياً مؤقتاً.");});};
  const mergeRegions=(map:RegionMap,items:{governorate:string;area?:string}[])=>items.reduce<RegionMap>((acc,item)=>{const g=(item.governorate||"").trim();const a=(item.area||"").trim();if(g)acc[g]=Array.from(new Set([...(acc[g]||[]),...(a?[a]:[])]));return acc;},{...map});
  const persistRegions=(r:RegionMap)=>commitWorkspace((current)=>({...current,regions:r}));
  const saveMerchantWithRegion=(m:Omit<Merchant,"id"|"history">)=>{
    if(editingMerchant){
      const targetId=editingMerchant.id;
      commitWorkspace((current)=>({
        ...current,
        merchants:current.merchants.map(x=>x.id===targetId?{...x,...m,id:targetId,history:x.history}:x),
        regions:mergeRegions(current.regions,[{governorate:m.governorate,area:m.area}]),
      }));
      toast.success("تم تحديث بيانات التاجر");
    }else{
      commitWorkspace((current)=>({
        ...current,
        merchants:[...current.merchants,{...m,id:Date.now(),history:[]}],
        regions:mergeRegions(current.regions,[{governorate:m.governorate,area:m.area}]),
      }));
      toast.success("تمت إضافة التاجر");
    }
    setEditingMerchant(null);
    setModal(null);
  };
  const deleteMerchant=(m:Merchant)=>{
    if(!window.confirm(`هل تريد حذف التاجر "${m.company}"؟ سيتم حذف بياناته وسجل مكالماته.`)) return;
    commitWorkspace((current)=>({...current,merchants:current.merchants.filter(x=>x.id!==m.id)}));
    if(selected?.id===m.id) setSelected(null);
    if(editingMerchant?.id===m.id) setEditingMerchant(null);
    toast.success("تم حذف التاجر");
  };
  const importMerchantsWithRegions=(rows:Omit<Merchant,"id"|"history">[])=>{commitWorkspace((current)=>({...current,merchants:[...current.merchants,...rows.map((m,i)=>({...m,id:Date.now()+i,history:[]}))],regions:mergeRegions(current.regions,rows)}));};
  const toggleOffer=(o:Offer)=>{commitWorkspace((current)=>({...current,offers:current.offers.map(x=>x.id===o.id?{...x,active:!x.active}:x)}));};
  const saveOffer=(data:Omit<Offer,"id">)=>{if(editingOffer){const targetId=editingOffer.id;commitWorkspace((current)=>({...current,offers:current.offers.map(x=>x.id===targetId?{...x,...data,id:targetId}:x)}));toast.success("تم تحديث العرض");}else{commitWorkspace((current)=>({...current,offers:[...current.offers,{...data,id:Date.now()}]}));toast.success("تمت إضافة العرض");}setEditingOffer(null);setModal(null);};
  const deleteOffer=(o:Offer)=>{commitWorkspace((current)=>({...current,offers:current.offers.filter(x=>x.id!==o.id)}));toast.success("تم حذف العرض");};
  const restoreBackup=(incoming:CrmWorkspace,mode:"replace"|"merge")=>{commitWorkspace((current)=>mode==="replace"?incoming:mergeWorkspaces(current,incoming));closeModal();toast.success(mode==="replace"?"تمت استعادة النسخة الاحتياطية وحفظها في قاعدة البيانات":"تم دمج النسخة الاحتياطية مع البيانات الحالية وحفظها في قاعدة البيانات");};
  const due=merchants.filter(m=>m.next===today || (m.next!=="—" && m.next<today));
  const governorateOptions=useMemo(()=>["الكل",...Array.from(new Set([...Object.keys(regions),...merchants.map(m=>m.governorate).filter(Boolean)]))],[regions,merchants]);
  const filtered=useMemo(()=>{
    const q=query.trim().toLowerCase();
    return merchants
      .filter(m=>(gov==="الكل"||m.governorate===gov)&&(status==="الكل"||m.status===status)&&(!q||`${m.company} ${m.contact} ${getMerchantPhones(m).join(" ")} ${m.area||""} ${m.address}`.toLowerCase().includes(q)))
      .sort((a,b)=>sort==="next"?(a.next||"9999").localeCompare(b.next||"9999"):b.last.localeCompare(a.last));
  },[merchants,gov,status,query,sort]);
  const stats=[{label:"إجمالي التجار",value:merchants.length,icon:UsersRound,color:"navy"},{label:"متابعات اليوم",value:due.length,icon:CalendarClock,color:"orange"},{label:"تجار مهتمون",value:merchants.filter(m=>m.status==="مهتم").length,icon:BarChart3,color:"green"},{label:"عروض نشطة",value:offers.filter(o=>o.active).length,icon:Package,color:"purple"}];
  const nav=[{id:"dashboard",label:"لوحة التحكم",icon:LayoutDashboard},{id:"merchants",label:"التجار والمتابعات",icon:Store},{id:"regions",label:"المحافظات والمناطق",icon:MapPin},{id:"offers",label:"المنتجات والعروض",icon:Package}];
  function updateMerchant(m:Merchant){commitWorkspace((current)=>({...current,merchants:current.merchants.map(x=>x.id===m.id?m:x)}));setSelected(m);}
  function copyText(text:string){navigator.clipboard?.writeText(text);setToastCopied(true);toast.success("تم نسخ الرسالة");setTimeout(()=>setToastCopied(false),1500)}
  function copyOfferDetails(o:Offer){const text=`${o.name} — السعر: ${money(o.final)} (بدلاً من ${money(o.original)}، خصم ${o.discount}%)${o.quantity?` | الكمية: ${o.quantity}`:""}${o.notes?` | ${o.notes}`:""}`;navigator.clipboard?.writeText(text);toast.success("تم نسخ تفاصيل العرض");}
  function prepareGroupNumber(m:Merchant){navigator.clipboard?.writeText(m.phone);toast.success("تم نسخ رقم التاجر — افتح الجروب وأضفه من إدارة الأعضاء");}
  function openExportDialog(){setExportGov("");setExportArea("الكل");setExportDialog("excel");}
  function openWhatsAppExportDialog(){setExportGov("الكل");setExportArea("الكل");setExportDialog("whatsapp");}
  function closeModal(){setModal(null);setEditingOffer(null);setEditingMerchant(null);}
  return <div dir="rtl" className="mgcrm-crm app-shell" data-db-state={databaseStatus}>
    <nav className="crm-tabs" aria-label="أقسام CRM">{nav.map(n => <button key={n.id} className={section===n.id?"crm-tab active":"crm-tab"} onClick={()=>setSection(n.id)}><n.icon size={16}/><span>{n.label}</span>{n.id==="merchants"&&due.length>0&&<b className="nav-count">{due.length}</b>}</button>)}<button type="button" className="crm-backup-btn" onClick={()=>setModal("backup")}><Download size={15}/><span>نسخة احتياطية</span></button></nav>
    <main className="main"><header className="topbar"><div><div className="breadcrumb">الرئيسية <span>/</span> {section==="dashboard"?"لوحة التحكم":section==="merchants"?"التجار والمتابعات":section==="regions"?"المحافظات والمناطق":"المنتجات والعروض"}</div><h1>{section==="dashboard"?"إدارة التجار وفرص البيع" : section==="merchants"?"التجار والمتابعات":section==="regions"?"المحافظات والمناطق":"المنتجات والعروض"}</h1></div><div className="top-actions"><button className="icon-btn" title="عرض المتابعات المستحقة" onClick={()=>setSection("merchants")}><Bell size={19}/><i/></button><div className="date-chip"><CalendarClock size={16}/> {new Intl.DateTimeFormat("ar-EG",{weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date())}</div></div></header>
    {section==="dashboard"&&<Dashboard stats={stats} due={due} merchants={merchants} offers={offers} governorates={governorateOptions.filter(x=>x!=="الكل").slice(0,4)} onGo={()=>setSection("merchants")} onSelect={m=>{setSelected(m);setModal("call")}}/>}
    {section==="merchants"&&<MerchantsPage filtered={filtered} totalCount={merchants.length} due={due} query={query} setQuery={setQuery} gov={gov} setGov={setGov} governorates={governorateOptions} status={status} setStatus={setStatus} sort={sort} setSort={setSort} onAdd={()=>{setEditingMerchant(null);setModal("merchant");}} onImport={()=>setModal("import")} onExport={openExportDialog} onExportWhatsApp={openWhatsAppExportDialog} onCall={(m:Merchant)=>{setSelected(m);setModal("call")}} onWhats={(m:Merchant)=>{setSelected(m);setModal("whatsapp")}} onEdit={(m:Merchant)=>{setEditingMerchant(m);setModal("merchant");}} onDelete={deleteMerchant} onGroup={prepareGroupNumber}/>}
    {section==="regions"&&<RegionsPage regions={regions} onSave={persistRegions}/>}
    {section==="offers"&&<OffersPage offers={offers} onAdd={()=>{setEditingOffer(null);setModal("offer")}} onEdit={(o:Offer)=>{setEditingOffer(o);setModal("offer")}} onToggle={toggleOffer} onCopy={copyOfferDetails} onDelete={deleteOffer}/>}
    </main>
    {modal&&<Modal title={modal==="merchant"?(editingMerchant?"تعديل بيانات التاجر":"إضافة تاجر جديد"):modal==="call"?"تسجيل نتيجة المكالمة":modal==="whatsapp"?"منشئ رسالة واتساب":modal==="offer"?(editingOffer?"تعديل العرض":"إضافة عرض جديد"):modal==="backup"?"النسخة الاحتياطية واستعادة البيانات":"استيراد التجار"} onClose={closeModal}>{modal==="merchant"&&<MerchantForm regions={regions} initial={editingMerchant} onSave={saveMerchantWithRegion}/>}{modal==="call"&&selected&&<CallForm merchant={selected} onSave={(m)=>{updateMerchant(m);closeModal();toast.success("تم حفظ نتيجة المكالمة")}}/>}{modal==="whatsapp"&&selected&&<WhatsAppForm merchant={selected} offers={offers.filter(o=>o.active)} onCopy={copyText}/>} {modal==="offer"&&<OfferForm initial={editingOffer} onSave={saveOffer}/>}{modal==="import"&&<ImportForm existing={merchants} onSave={rows=>{importMerchantsWithRegions(rows);closeModal();toast.success(`تم استيراد ${rows.length} تاجر`)}}/>}{modal==="backup"&&<BackupRestoreModal workspace={workspace} onDownload={()=>downloadWorkspaceBackup(workspace)} onRestore={restoreBackup}/>}</Modal>}
    {exportDialog&&<Modal title={exportDialog==="whatsapp"?"تصدير CSV واتساب (اسم + رقم)":"تحميل Excel حسب المحافظة والمنطقة"} onClose={()=>setExportDialog(null)}><ExportForm regions={regions} governorates={governorateOptions.filter(x=>x!=="الكل")} value={exportGov} areaValue={exportArea} mode={exportDialog} onChange={(g,a)=>{setExportGov(g);setExportArea(a)}} onExport={()=>{if(exportDialog==="whatsapp"){exportWhatsAppContactsCsv(merchants,{governorate:exportGov,area:exportArea==="الكل"?"":exportArea});}else{exportRegionWorkbook(merchants,offers,regions,{governorate:exportGov,area:exportArea==="الكل"?"":exportArea});}setExportDialog(null);}}/></Modal>}
  </div>
}

function Dashboard({stats,due,merchants,offers,governorates,onGo,onSelect}:{stats:any[];due:Merchant[];merchants:Merchant[];offers:Offer[];governorates:string[];onGo:()=>void;onSelect:(m:Merchant)=>void}){return <div className="content"><div className="hero-row"><div><p className="eyebrow">نظرة سريعة على أداء الفريق</p><h2>كل متابعة في مكانها الصحيح.</h2><p className="muted">تابع التجار، سجّل المكالمات، وابدأ يومك بالأولوية الأعلى.</p></div><Button onClick={onGo}><Plus size={17}/> إضافة تاجر</Button></div><div className="stat-grid">{stats.map(s=><div className={`stat-card ${s.color}`} key={s.label}><div className="stat-icon"><s.icon size={19}/></div><div><span>{s.label}</span><strong>{s.value}</strong></div><ArrowUpLeft size={17} className="trend"/></div>)}</div><div className="section-grid"><section className="panel priority-panel"><div className="panel-head"><div><h3>المتابعات المستحقة</h3><span>أولوية اليوم — {due.length} تجار</span></div><button className="text-btn" onClick={onGo}>عرض الكل <ArrowUpLeft size={15}/></button></div>{due.length?<div className="priority-list">{due.slice(0,4).map(m=><div className="priority-row" key={m.id}><div className="merchant-mini"><div className="merchant-avatar">{(m.company||"؟")[0]}</div><div><strong>{m.company}</strong><span>{m.contact} · {m.governorate}{m.area?` · ${m.area}`:""}</span></div></div><span className={`status ${statusClass[m.status]}`}>{m.status}</span><Button size="sm" variant="outline" onClick={()=>onSelect(m)}><Phone size={14}/> سجّل المكالمة</Button></div>)}</div>:<Empty text="لا توجد متابعات مستحقة اليوم"/>}</section><section className="panel"><div className="panel-head"><div><h3>توزيع التجار</h3><span>حسب المحافظات التي أضفتها</span></div><BarChart3 size={18} className="muted-icon"/></div><div className="bars">{governorates.map(g=>{const n=merchants.filter(m=>m.governorate===g).length;const pct=merchants.length?Math.max(n/merchants.length*100,8):0;return <div className="bar-row" key={g}><span>{g}</span><div className="bar-track"><i style={{width:`${pct}%`}}/></div><b>{n}</b></div>})}</div><div className="offer-callout"><div className="offer-callout-icon"><Package size={17}/></div><div><strong>{offers.filter(o=>o.active).length} عروض نشطة</strong><span>جاهزة للإرسال على واتساب</span></div></div></section></div><section className="panel quick-panel"><div className="quick-title"><div className="pulse-dot"/><div><strong>سير العمل اليومي</strong><span>ملخص حركة فريق المبيعات</span></div></div><div className="workflow"><div><b>{merchants.filter(m=>m.status==="جديد").length}</b><span>تجار جدد</span></div><div><b>{merchants.filter(m=>m.status==="تم الاتصال").length}</b><span>تم الاتصال</span></div><div><b>{merchants.filter(m=>m.status==="مهتم").length}</b><span>مهتمون</span></div><div><b>{merchants.filter(m=>m.status.includes("تعاقد")).length}</b><span>طلبات عروض</span></div></div></section></div>}

function MerchantsPage(p:any){return <div className="content"><div className="page-actions"><div><p className="eyebrow">قاعدة بيانات العملاء</p><h2>التجار والمتابعات</h2><p className="muted">إدارة كل فرص البيع وسجل التواصل من شاشة واحدة.</p></div><div className="button-row"><Button variant="outline" onClick={p.onExportWhatsApp}><MessageCircle size={16}/> CSV واتساب (اسم + رقم)</Button><Button variant="outline" onClick={p.onExport}><Download size={16}/> تحميل Excel حسب المناطق</Button><Button variant="outline" onClick={p.onImport}><Upload size={16}/> استيراد بيانات</Button><Button onClick={p.onAdd}><Plus size={17}/> إضافة تاجر</Button></div></div><div className="filter-bar"><div className="search-box"><Search size={17}/><Input value={p.query} onChange={e=>p.setQuery(e.target.value)} placeholder="ابحث باسم الشركة، المسؤول أو رقم الهاتف..."/></div><select value={p.gov} onChange={e=>p.setGov(e.target.value)}>{p.governorates.map((x:string)=><option key={x}>{x}</option>)}</select><select value={p.status} onChange={e=>p.setStatus(e.target.value)}>{statuses.map((x:string)=><option key={x}>{x}</option>)}</select><select value={p.sort} onChange={e=>p.setSort(e.target.value)}><option value="next">الأقرب متابعة</option><option value="last">أحدث تواصل</option></select><Filter size={17} className="muted-icon"/></div><div className="table-panel"><div className="table-summary"><span>عرض <b>{p.filtered.length}</b> من {p.totalCount} تاجر</span><span className="sync"><Check size={14}/> محفوظ تلقائياً</span></div><div className="table-wrap"><table><thead><tr><th>التاجر</th><th>المحافظة / المنطقة</th><th>الحالة</th><th>آخر تواصل</th><th>المتابعة القادمة</th><th>إجراء</th></tr></thead><tbody>{p.filtered.map((m:Merchant)=><tr key={m.id}><td><div className="merchant-cell"><div className="merchant-avatar">{(m.company||"؟")[0]}</div><div><strong>{m.company}</strong>{m.contact&&<span>{m.contact}</span>}<div className="merchant-phones">{getMerchantPhones(m).map((phone,i)=><span className={i===0?"phone-pill primary":"phone-pill"} key={`${m.id}-${phone}`}>{i===0?"أساسي: ":`${i+1}: `}{phone}</span>)}</div></div></div></td><td><span className="location"><MapPin size={13}/>{m.governorate}{m.area?` · ${m.area}`:""}</span></td><td><span className={`status ${statusClass[m.status]}`}>{m.status}</span></td><td className="muted-cell">{m.last}</td><td><span className={m.next===today?"due-date":"date-cell"}><CalendarClock size={13}/>{m.next===today?"اليوم":m.next}</span></td><td><div className="row-actions"><button title="تسجيل مكالمة" onClick={()=>p.onCall(m)}><Phone size={16}/></button><button title="واتساب" onClick={()=>p.onWhats(m)}><MessageCircle size={16}/></button><button title="تعديل التاجر" onClick={()=>p.onEdit(m)}><Pencil size={16}/></button><button title="نسخ الرقم لتجهيز إضافته للجروب" onClick={()=>p.onGroup(m)}><UserPlus size={16}/></button><button title="حذف التاجر" className="danger" onClick={()=>p.onDelete(m)}><Trash2 size={16}/></button></div></td></tr>)}</tbody></table>{!p.filtered.length&&<Empty text="لا يوجد تجار بهذه الفلاتر"/>}</div></div></div>}

function RegionsPage({regions,onSave}:{regions:RegionMap;onSave:(r:RegionMap)=>void}){const [governorate,setGovernorate]=useState("");const [area,setArea]=useState("");const [selected,setSelected]=useState(Object.keys(regions)[0]||"");const entries=Object.entries(regions);function addRegion(e:FormEvent){e.preventDefault();const g=governorate.trim();const a=area.trim();if(!g||!a)return;onSave({...regions,[g]:Array.from(new Set([...(regions[g]||[]),a]))});setSelected(g);setGovernorate("");setArea("");toast.success("تم حفظ المنطقة تحت المحافظة المحددة")};return <div className="content"><div className="page-actions"><div><p className="eyebrow">تقسيم جغرافي منظم</p><h2>المحافظات والمناطق</h2><p className="muted">كل منطقة فرعية تظل تابعة لمحافظتها ولا تظهر مع مناطق محافظة أخرى.</p></div></div><div className="region-layout"><section className="panel"><div className="panel-head"><div><h3>إضافة تقسيم جديد</h3><span>اكتب أي عدد من المحافظات والمناطق</span></div><MapPin size={18} className="muted-icon"/></div><form className="region-form" onSubmit={addRegion}><label>المحافظة أو القطاع الرئيسي<Input required value={governorate} onChange={e=>setGovernorate(e.target.value)} placeholder="مثال: الدقهلية أو قطاع القناة"/></label><label>المنطقة التابعة<Input required value={area} onChange={e=>setArea(e.target.value)} placeholder="مثال: المنصورة أو حي الأربعين"/></label><Button type="submit"><Plus size={16}/> حفظ المنطقة تحت محافظتها</Button></form><div className="region-note"><Check size={15}/> لن يتم دمج منطقة مع محافظة أخرى إلا إذا كتبتها تحتها بنفسك.</div></section><section className="panel region-list-panel"><div className="panel-head"><div><h3>التقسيم الحالي</h3><span>{entries.length} محافظات أو قطاعات · {entries.reduce((n,[,areas])=>n+areas.length,0)} مناطق فرعية</span></div></div>{entries.length?<div className="region-list">{entries.map(([g,areas])=><button className={selected===g?"region-row selected":"region-row"} key={g} onClick={()=>setSelected(g)}><div className="region-name"><div className="region-icon"><MapPin size={15}/></div><div><strong>{g}</strong><span>{areas.length} مناطق فرعية</span></div></div><ChevronDown size={16}/></button>)}</div>:<Empty text="أضف أول محافظة ومنطقة من النموذج"/>}{selected&&regions[selected]&&<div className="area-pills"><span>مناطق {selected}:</span>{regions[selected].map(a=><b key={a}>{a}</b>)}</div>}</section></div></div>}

function OffersPage({offers,onAdd,onEdit,onToggle,onCopy,onDelete}:{offers:Offer[];onAdd:()=>void;onEdit:(o:Offer)=>void;onToggle:(o:Offer)=>void;onCopy:(o:Offer)=>void;onDelete:(o:Offer)=>void}){
  const [openMenuId,setOpenMenuId]=useState<number|null>(null);
  const [confirmDeleteId,setConfirmDeleteId]=useState<number|null>(null);
  useEffect(()=>{
    if(openMenuId===null)return;
    const close=()=>{setOpenMenuId(null);setConfirmDeleteId(null);};
    const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape")close();};
    window.addEventListener("click",close);
    window.addEventListener("keydown",onKey);
    return()=>{window.removeEventListener("click",close);window.removeEventListener("keydown",onKey);};
  },[openMenuId]);
  return <div className="content"><div className="page-actions"><div><p className="eyebrow">كتالوج البيع</p><h2>المنتجات والعروض</h2><p className="muted">حدّث الأسعار والشروط، واجعل العروض المناسبة جاهزة لفريق المبيعات.</p></div>{canManageOffers() && <Button onClick={onAdd}><Plus size={17}/> إضافة عرض جديد</Button>}</div>{offers.length?<div className="offer-grid">{offers.map(o=><div className={`offer-card ${!o.active?"inactive":""}`} key={o.id}><div className="offer-top"><span className={o.active?"active-pill":"inactive-pill"}><i/>{o.active?"نشط":"مخفي"}</span><div className="offer-menu-wrap" onClick={e=>e.stopPropagation()}><button type="button" className="more-button" title="خيارات العرض" aria-label="خيارات العرض" aria-expanded={openMenuId===o.id} onClick={()=>{setOpenMenuId(openMenuId===o.id?null:o.id);setConfirmDeleteId(null);}}><MoreHorizontal size={18}/></button>{openMenuId===o.id&&<div className="offer-menu" role="menu">{canManageOffers() && <button type="button" role="menuitem" onClick={()=>{setOpenMenuId(null);onEdit(o);}}>تعديل العرض</button>}<button type="button" role="menuitem" onClick={()=>{setOpenMenuId(null);onCopy(o);}}>نسخ التفاصيل</button>{canManageOffers() && <button type="button" role="menuitem" onClick={()=>{setOpenMenuId(null);onToggle(o);}}>{o.active?"إخفاء العرض":"تفعيل العرض"}</button>}{canManageOffers() && (confirmDeleteId===o.id?<button type="button" role="menuitem" className="danger" onClick={()=>{setOpenMenuId(null);setConfirmDeleteId(null);onDelete(o);}}>تأكيد الحذف؟</button>:<button type="button" role="menuitem" className="danger" onClick={()=>setConfirmDeleteId(o.id)}>حذف العرض</button>)}</div>}</div></div><h3>{o.name}</h3><p className="offer-qty"><Package size={14}/>{o.quantity}</p><div className="price-row"><div><span>السعر بعد الخصم</span><strong>{money(o.final)}</strong></div><div className="discount">-{o.discount}%</div><del>{money(o.original)}</del></div><p className="offer-note">{o.notes}</p><div className="offer-actions">{canManageOffers() ? <><Button size="sm" variant={o.active?"outline":"default"} onClick={()=>onToggle(o)}>{o.active?"إخفاء العرض":"تفعيل العرض"}</Button><button type="button" className="edit-link" onClick={()=>onEdit(o)}><Settings2 size={14}/> تعديل</button></> : <span className="muted" style={{fontSize:12}}>عرض/نسخ فقط (تعديل الأسعار للمشرف/الإدارة)</span>}</div></div>)}</div>:<Empty text="لا توجد عروض مسجلة بعد"/>}</div>;
}

function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:any}){return <div className="modal-backdrop" onMouseDown={onClose}><div className="modal" onMouseDown={e=>e.stopPropagation()}><div className="modal-head"><h3>{title}</h3><button onClick={onClose}><X size={18}/></button></div>{children}</div></div>}
function CallForm({merchant,onSave}:{merchant:Merchant;onSave:(m:Merchant)=>void}){const [result,setResult]=useState<Status>(merchant.status);const [note,setNote]=useState("");const [next,setNext]=useState(merchant.next==="—"?today:merchant.next);const newDate=callDateLabel();return <form onSubmit={e=>{e.preventDefault();onSave({...merchant,status:result,last:newDate,next,notes:note||merchant.notes,history:[{date:newDate,result,note:note||"بدون ملاحظات"},...merchant.history]})}}><div className="call-target"><div className="merchant-avatar large">{(merchant.company||"؟")[0]}</div><div><strong>{merchant.company}</strong><span>{merchant.contact} · {merchant.phone}</span></div></div><div className="history-heading"><div><strong>سجل المكالمات السابق</strong><span>كل مكالمة تضاف هنا ولا تحذف القديمة</span></div><span className="history-count">{merchant.history.length} سجل</span></div>{merchant.history.length?<div className="call-history">{merchant.history.map((h,i)=><div className="history-item" key={`${h.date}-${i}`}><div className="history-dot"/><div><div className="history-meta"><strong>{h.result}</strong><span>{h.date}</span></div><p>{h.note}</p></div></div>)}</div>:<div className="no-history">لم يتم تسجيل مكالمات لهذا التاجر بعد. أول مكالمة ستظهر هنا.</div>}<div className="new-call-label"><span>إضافة مكالمة جديدة</span><small>سيتم حفظها فوق السجل السابق بدون استبداله</small></div><label>نتيجة التواصل<select value={result} onChange={e=>setResult(e.target.value as Status)}>{statuses.slice(1).map(x=><option key={x}>{x}</option>)}</select></label><label>ماذا قال التاجر اليوم؟<textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="اكتب كلام التاجر، الاعتراض، الاتفاق أو المطلوب في هذه المكالمة فقط..." rows={4}/></label><label>موعد المتابعة القادمة<input type="date" value={next} onChange={e=>setNext(e.target.value)}/><small className="input-help">اختار تاريخ بكرة أو أي موعد قادم. سيتم تذكيرك من لوحة التحكم.</small></label><Button type="submit" className="full-btn"><Check size={16}/> حفظ المكالمة والمتابعة</Button></form>}

function MerchantForm({regions,initial,onSave}:{regions:RegionMap;initial?:Merchant|null;onSave:(m:Omit<Merchant,"id"|"history">)=>void}){
  const [company,setCompany]=useState(initial?.company??"");const [contact,setContact]=useState(initial?.contact??"");
  const [phones,setPhones]=useState(()=>{const saved=initial?getMerchantPhones(initial):[];return saved.length?saved:["","",""];});
  const [gov,setGov]=useState(initial?.governorate??"");const [area,setArea]=useState(initial?.area??"");const [newArea,setNewArea]=useState("");const [address,setAddress]=useState(initial?.address??"");const [next,setNext]=useState(initial?.next&&initial.next!=="—"?initial.next:today);
  const knownAreas=regions[gov]||[];const selectedArea=area==="__new__"?newArea:area;
  const setPhone=(index:number,value:string)=>setPhones(current=>current.map((phone,i)=>i===index?value:phone));
  return <form onSubmit={e=>{
    e.preventDefault();const cleanPhones=Array.from(new Set(phones.map(phone=>phone.trim()).filter(Boolean)));
    if(!cleanPhones.length)return;
    onSave({company:company.trim(),contact:contact.trim(),phone:cleanPhones[0],phones:cleanPhones,governorate:gov.trim(),area:selectedArea.trim(),address:address.trim(),status:initial?.status??"جديد",last:initial?.last??"—",next,interest:initial?.interest??"",notes:initial?.notes??""});
  }}>
    <div className="form-grid">
      <label>اسم الشركة أو المحل *<Input required value={company} onChange={e=>setCompany(e.target.value)} placeholder="مثال: محلات البركة"/></label>
      <label>اسم المسؤول<Input value={contact} onChange={e=>setContact(e.target.value)} placeholder="الاسم بالكامل"/></label>
    </div>
    <div className="phone-fields">
      <div className="phone-fields-head"><span>أرقام التاجر</span><small>احفظ حتى 3 أرقام لكل تاجر</small></div>
      {phones.map((phone,index)=><label key={index}>{index===0?"رقم الهاتف الأساسي *":`رقم الهاتف ${index+1}`}<div className="phone-row-input"><Input required={index===0} inputMode="tel" dir="ltr" value={phone} onChange={e=>setPhone(index,e.target.value)} placeholder={index===0?"01xxxxxxxxx":"اختياري"}/>{index>0&&<button type="button" className="phone-remove-btn" aria-label="حذف الرقم" onClick={()=>setPhones(current=>current.filter((_,i)=>i!==index))}><X size={14}/></button>}</div></label>)}
      <button type="button" className="phone-pick" onClick={()=>setPhones(current=>[...current,""])}>+ إضافة رقم آخر</button>
    </div>
    <div className="form-grid">
      <label>المحافظة / المنطقة الرئيسية *<Input required list="mg-governorates" value={gov} onChange={e=>{setGov(e.target.value);setArea("");}} placeholder="اكتب اسم المحافظة أو القطاع"/><datalist id="mg-governorates">{Object.keys(regions).map(g=><option key={g} value={g}/>)}</datalist></label>
      <label>موعد أول متابعة<input type="date" value={next} onChange={e=>setNext(e.target.value)}/></label>
    </div>
    <label>المنطقة الفرعية<select value={area} onChange={e=>setArea(e.target.value)} disabled={!gov}><option value="">اختر منطقة محفوظة أو أضف منطقة جديدة</option>{knownAreas.map(a=><option key={a} value={a}>{a}</option>)}<option value="__new__">+ إضافة منطقة جديدة تحت {gov||"المحافظة"}</option></select></label>
    {area==="__new__"&&<label>اسم المنطقة الجديدة<Input required value={newArea} onChange={e=>setNewArea(e.target.value)} placeholder="مثال: مركز طوخ / حي شرق"/></label>}
    <label>العنوان بالتفصيل<Input value={address} onChange={e=>setAddress(e.target.value)} placeholder="الشارع، رقم المحل، علامة مميزة"/></label>
    <Button type="submit" className="full-btn"><Plus size={16}/> {initial?"حفظ التعديلات":"حفظ التاجر"}</Button>
  </form>;
}
function OfferForm({initial,onSave}:{initial?:Offer|null;onSave:(o:Omit<Offer,"id">)=>void}){const [name,setName]=useState(initial?.name??"");const [original,setOriginal]=useState(initial?String(initial.original):"");const [discount,setDiscount]=useState(initial?String(initial.discount):"5");const [quantity,setQuantity]=useState(initial?.quantity??"");const [notes,setNotes]=useState(initial?.notes??"شروط التعامل حسب اتفاق الشركة");const basePrice=Math.max(0,Number(original||0));const discountPct=Math.min(100,Math.max(0,Number(discount||0)));const final=Math.max(0,basePrice*(1-discountPct/100));return <form onSubmit={e=>{e.preventDefault();onSave({name:name.trim(),original:basePrice,discount:discountPct,final,quantity:quantity.trim(),notes:notes.trim()||"شروط التعامل حسب اتفاق الشركة",active:initial?.active??true})}}><label>اسم المنتج أو العرض *<Input required value={name} onChange={e=>setName(e.target.value)} placeholder="اسم المنتج"/></label><div className="form-grid"><label>السعر الأساسي<Input type="number" min={0} step="any" value={original} onChange={e=>setOriginal(e.target.value)}/></label><label>الخصم %<Input type="number" min={0} max={100} step="any" value={discount} onChange={e=>setDiscount(e.target.value)}/></label></div><label>الحد الأدنى للكمية<Input value={quantity} onChange={e=>setQuantity(e.target.value)} placeholder="كرتونة / دستة / 10 قطع"/></label><label>شروط التعامل والملاحظات<textarea rows={2} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="شروط التعامل أو تفاصيل العرض..."/></label><div className="calculated">السعر النهائي المحسوب <strong>{money(final)}</strong></div><Button type="submit" className="full-btn"><Check size={16}/> {initial?"حفظ التعديلات":"حفظ العرض"}</Button></form>}
function WhatsAppForm({merchant,offers,onCopy}:{merchant:Merchant;offers:Offer[];onCopy:(x:string)=>void}){const [chosen,setChosen]=useState<number[]>(offers.slice(0,2).map(o=>o.id));const selected=offers.filter(o=>chosen.includes(o.id));const location=[merchant.governorate,merchant.area].filter(Boolean).join("، ");const text=`أهلاً أ/ ${merchant.contact || merchant.company}،\nمعك فريق المصطفى جروب MG Group.\nيسعدنا تقديم عروضنا المناسبة لتاجر ${merchant.company} في ${location}:\n\n${selected.map(o=>`• ${o.name} — ${money(o.final)} / ${o.quantity}`).join("\n")}\n\nشروط التعامل: ${selected.map(o=>o.notes).join(" — ")}\n\nهل يناسبك أن نرسل لك التفاصيل كاملة؟`;return <div><div className="wa-recipient"><MessageCircle size={18}/><div><strong>{merchant.company}</strong><span>{merchant.phone} · {location}</span></div></div><p className="field-hint">اختر العروض التي تريد إرسالها:</p><div className="offer-picks">{offers.map(o=><button className={chosen.includes(o.id)?"offer-pick selected":"offer-pick"} key={o.id} onClick={()=>setChosen(chosen.includes(o.id)?chosen.filter(x=>x!==o.id):[...chosen,o.id])}><span>{chosen.includes(o.id)?<Check size={14}/>:<span className="empty-check"/>}</span><div><strong>{o.name}</strong><small>{money(o.final)} · {o.quantity}</small></div></button>)}</div><div className="message-preview">{text}</div><div className="modal-buttons"><Button variant="outline" onClick={()=>onCopy(text)}><Copy size={15}/> نسخ الرسالة</Button><a className="mgcrm-button" href={`https://wa.me/${merchant.phone.replace(/^0/,"20")}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><MessageCircle size={15}/> فتح واتساب</a></div></div>}
function ExportForm({regions,governorates,value,areaValue,mode,onChange,onExport}:{regions:RegionMap;governorates:string[];value:string;areaValue:string;mode:"excel"|"whatsapp";onChange:(governorate:string,area:string)=>void;onExport:()=>void}){
  const areas=value&&value!=="الكل"?(regions[value]||[]):[];
  const isWhatsApp=mode==="whatsapp";
  const canExport=isWhatsApp?true:!!value&&value!=="الكل";
  const scopeLabel=value==="الكل"?"كل البيانات":value?`${value}${areaValue!=="الكل"?` — ${areaValue}`:""}`:"";
  return <form onSubmit={e=>{e.preventDefault();if(canExport)onExport()}}>
    <p className="field-hint">{isWhatsApp?"اختار المحافظة/المنطقة اللي عايز تنزل بياناتها، أو اختار كل البيانات. الملف هيكون CSV فيه الاسم ورقم الهاتف فقط.":"اختار محافظة أو قطاعًا، ثم اختار المنطقة التابعة له. سيتم تنزيل شيت واحد فقط لهذا الاختيار."}</p>
    <label>المحافظة / القطاع الرئيسي
      <select required={!isWhatsApp} value={value} onChange={e=>onChange(e.target.value|| (isWhatsApp?"الكل":""),"الكل")}>
        {isWhatsApp?<option value="الكل">كل المحافظات (كل البيانات)</option>:<option value="">اختار المحافظة أو القطاع</option>}
        {governorates.map(g=><option key={g} value={g}>{g}</option>)}
      </select>
    </label>
    <label>المنطقة التابعة
      <select value={areaValue} onChange={e=>onChange(value,e.target.value)} disabled={!value||value==="الكل"}>
        <option value="الكل">{value&&value!=="الكل"?`كل مناطق ${value}`:"كل المناطق"}</option>
        {areas.map(a=><option key={a} value={a}>{a}</option>)}
      </select>
    </label>
    <div className="region-note"><Download size={15}/> {isWhatsApp?`سيتم تنزيل CSV (اسم + رقم) لـ ${scopeLabel||"كل البيانات"}.`:`سيتم تنزيل شيت باسم ${scopeLabel||"المحافظة المختارة"} فقط.`}</div>
    <Button type="submit" className="full-btn" disabled={!canExport}><Download size={16}/> {isWhatsApp?"تنزيل CSV واتساب":"تنزيل شيت Excel"}</Button>
  </form>;
}

function ImportForm({existing,onSave}:{existing:Merchant[];onSave:(rows:any[])=>void}){
  const [raw,setRaw]=useState("اسم الشركة,اسم المسؤول,الهاتف الأساسي,الهاتف الثاني,الهاتف الثالث,المحافظة,المنطقة\n");
  const parsedLines=raw.split(/\r?\n/).filter(line=>line.trim()).map(parseCsvRow);
  const hasHeader=parsedLines.length>0&&parsedLines[0][0]?.includes("اسم الشركة");
  const hasThreePhoneColumns=hasHeader&&parsedLines[0].some(cell=>cell.includes("الهاتف الثاني"));
  const dataRows=parsedLines.slice(hasHeader?1:0);
  const usedPhones=new Set(existing.flatMap(merchant=>getMerchantPhones(merchant).map(phone=>phone.replace(/\s+/g,""))));
  const rows=dataRows.map((columns,index)=>{
    const [company,contact]=columns;
    const phoneValues=hasThreePhoneColumns?columns.slice(2,5):[columns[2]];
    const governorate=hasThreePhoneColumns?columns[5]:columns[3];
    const area=hasThreePhoneColumns?columns[6]:columns[4];
    const phones=Array.from(new Set(phoneValues.map(phone=>(phone||"").trim()).filter(Boolean)));
    const duplicate=phones.some(phone=>usedPhones.has(phone.replace(/\s+/g,"")));
    phones.forEach(phone=>usedPhones.add(phone.replace(/\s+/g,"")));
    return {id:index,company:(company||"").trim(),contact:(contact||"").trim(),phone:phones[0]||"",phones,governorate:(governorate||"").trim(),area:(area||"").trim(),address:"",status:"جديد" as Status,last:"—",next:today,interest:"",notes:"",duplicate};
  }).filter(row=>row.company);
  const duplicates=rows.filter(row=>row.duplicate).length;
  return <form onSubmit={e=>{e.preventDefault();onSave(rows.filter(row=>!row.duplicate&&row.phone).map(({duplicate:_duplicate,id:_id,...merchant})=>merchant));}}>
    <p className="field-hint">الصق CSV بالترتيب: اسم الشركة، المسؤول، الهاتف الأساسي، الهاتف الثاني، الهاتف الثالث، المحافظة، المنطقة. يقبل أيضًا القالب القديم ذي الخمسة أعمدة.</p>
    <textarea rows={7} value={raw} onChange={e=>setRaw(e.target.value)}/>
    {duplicates>0&&<div className="warning-box"><Bell size={16}/> يوجد {duplicates} سجل به رقم مكرر وسيتم تجاهله.</div>}
    <div className="import-preview">سيتم إضافة <strong>{rows.filter(row=>!row.duplicate&&row.phone).length}</strong> سجل جديد</div>
    <Button type="submit" className="full-btn"><Upload size={16}/> استيراد البيانات</Button>
  </form>;
}
function BackupRestoreModal({workspace,onDownload,onRestore}:{workspace:CrmWorkspace;onDownload:()=>void;onRestore:(w:CrmWorkspace,mode:"replace"|"merge")=>void}){
  const [fileName,setFileName]=useState("");
  const [parsed,setParsed]=useState<ParsedBackup|null>(null);
  const [error,setError]=useState("");
  const [mode,setMode]=useState<"replace"|"merge">("replace");
  const totalCalls=workspace.merchants.reduce((sum,m)=>sum+m.history.length,0);
  const totalAreas=Object.values(workspace.regions).reduce((sum,areas)=>sum+areas.length,0);
  async function handleFileChange(file:File|null){
    setError("");
    setParsed(null);
    if(!file){setFileName("");return;}
    setFileName(file.name);
    try{
      const text=await file.text();
      setParsed(parseCrmBackupText(text));
    }catch(err){
      setError(err instanceof Error?err.message:"تعذر قراءة ملف النسخة الاحتياطية");
    }
  }
  const previewCalls=parsed?parsed.workspace.merchants.reduce((sum,m)=>sum+m.history.length,0):0;
  const previewAreas=parsed?Object.values(parsed.workspace.regions).reduce((sum,areas)=>sum+areas.length,0):0;
  return <div className="backup-stack">
    <section className="backup-card">
      <h4>1. تنزيل نسخة احتياطية كاملة (من جهازك الحالي)</h4>
      <p>يحفظ هذا الملف كل التجار وسجل مكالماتهم والمحافظات والمناطق والعروض في ملف واحد لنقله إلى السيرفر الجديد.</p>
      <div className="backup-stats">
        <span>{workspace.merchants.length} تاجر</span>
        <span>{totalCalls} مكالمة مسجلة</span>
        <span>{Object.keys(workspace.regions).length} محافظة ({totalAreas} منطقة)</span>
        <span>{workspace.offers.length} عرض</span>
      </div>
      <Button type="button" className="full-btn" onClick={onDownload}><Download size={16}/> تنزيل ملف النسخة الاحتياطية (.json)</Button>
    </section>
    <section className="backup-card">
      <h4>2. رفع واستعادة نسخة احتياطية (على الدومين والسيرفر الجديد)</h4>
      <p>اختر ملف <code>.json</code> الذي نزّلته سابقاً ليتم حفظه مباشرة في قاعدة بيانات السيرفر.</p>
      <input className="mgcrm-input backup-file-input" type="file" accept=".json,application/json" onChange={e=>void handleFileChange(e.target.files?.[0]||null)}/>
      {error&&<div className="warning-box"><Bell size={16}/><span>{error}</span></div>}
      {parsed&&<>
        <div className="import-preview">
          ملف جاهز: <strong>{fileName}</strong>
          {parsed.exportedAt&&<> · بتاريخ {new Date(parsed.exportedAt).toLocaleString("ar-EG")}</>}
          <br/>
          يحتوي على <strong>{parsed.workspace.merchants.length}</strong> تاجر، <strong>{previewCalls}</strong> مكالمة، <strong>{Object.keys(parsed.workspace.regions).length}</strong> محافظة ({previewAreas} منطقة)، و<strong>{parsed.workspace.offers.length}</strong> عرض.
        </div>
        <div className="backup-modes">
          <label className="backup-mode">
            <input type="radio" name="backup-mode" checked={mode==="replace"} onChange={()=>setMode("replace")}/>
            <div>
              <strong>استبدال كامل بالنسخة (موصى به عند الرفع على سيرفر جديد)</strong>
              <small>يستعيد النسخة الاحتياطية كما هي ويحفظها في PostgreSQL.</small>
            </div>
          </label>
          <label className="backup-mode">
            <input type="radio" name="backup-mode" checked={mode==="merge"} onChange={()=>setMode("merge")}/>
            <div>
              <strong>دمج مع البيانات الحالية</strong>
              <small>يُبقي التجار والعروض الموجودة حالياً ويضيف الجديد من الملف بدون تكرار.</small>
            </div>
          </label>
        </div>
        <Button type="button" className="full-btn" onClick={()=>onRestore(parsed.workspace,mode)}><Upload size={16}/> استعادة وحفظ في قاعدة البيانات</Button>
      </>}
    </section>
  </div>;
}

function Empty({text}:{text:string}){return <div className="empty"><ClipboardList size={22}/><span>{text}</span></div>}
