export const limits={image:9,video:3,audio:3};
export const referenceAlias=/@(Image|Video|Audio)[_-]?(\d+)(?![\p{L}\p{M}\p{N}_@/\\-]|\.[\p{L}\p{N}_])/giu;
export function mapMentions(text,convert){
  return text.replace(referenceAlias,(label,type,number,index)=>{
    // Avoid lookbehind on older WebKit. Keep emails, handles and paths intact.
    if(index&&/[\p{L}\p{M}\p{N}_.@+%/\\-]/u.test(text[index-1]))return label;
    return convert('@'+type[0].toUpperCase()+type.slice(1).toLowerCase()+'-'+number,index,label);
  });
}
export const normalizeMentions=text=>mapMentions(text,label=>label);
