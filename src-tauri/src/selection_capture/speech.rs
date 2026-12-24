use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all="camelCase")]
pub struct Speech {
    pub id:u64, pub epoch:u64, pub capture_id:u64, pub translated:bool,
    pub text:String, pub paused:bool, pub phase:String,
    #[serde(skip)] pub voice:String,
    #[serde(skip)] pub anchor:[i32;4],
}
pub struct Translation {pub epoch:u64,pub id:u64,pub text:String,pub language:String}
#[derive(Default)]
pub struct Speeches {next:u64,pub active:Option<Speech>,pub translation:Option<Translation>}
impl Speeches {
    pub fn start(&mut self,epoch:u64,capture_id:u64,translated:bool,text:String,language:&str)->Speech {
        self.next=self.next.wrapping_add(1).max(1);
        // The existing gateway permits Chinese and English voices only.
        let voice=if language=="zh-CN"{"zh-CN-XiaoxiaoNeural"}else{"en-US-AriaNeural"};
        let value=Speech{id:self.next,epoch,capture_id,translated,text,paused:false,phase:"loading".into(),voice:voice.into(),anchor:[0;4]};
        self.active=Some(value.clone());value
    }
    pub fn get(&self,id:u64)->Result<Speech,String>{self.active.as_ref().filter(|s|s.id==id).cloned().ok_or("朗读已结束".into())}
    pub fn finish(&mut self,id:u64){if self.active.as_ref().is_some_and(|s|s.id==id){self.active=None;}}
    pub fn resume(&mut self,id:u64)->Result<(),String>{
        let old=self.get(id)?;
        if old.phase=="error"{self.next=self.next.wrapping_add(1).max(1);self.active=Some(Speech{id:self.next,phase:"loading".into(),paused:false,..old});}
        else if let Some(s)=self.active.as_mut(){s.paused=false;}
        Ok(())
    }
    pub fn reset(&mut self){self.active=None;self.translation=None;}
}
#[cfg(test)] mod tests {
 use super::*;
 #[test] fn immutable_audio_survives_selection_changes_and_rejects_late_completion(){
  let mut s=Speeches::default();let first=s.start(1,2,false,"虚构原文".into(),"zh-CN");
  s.translation=None;assert_eq!(s.get(first.id).unwrap().text,"虚构原文");
  let second=s.start(1,3,true,"Fictional result".into(),"en-US");s.finish(first.id);
  assert_eq!(s.get(second.id).unwrap().voice,"en-US-AriaNeural");assert!(s.get(first.id).is_err());
  s.reset();assert!(s.get(second.id).is_err());assert!(s.start(2,1,false,"新文字".into(),"zh-CN").id>second.id);
 }
 #[test] fn compact_retry_keeps_original_text_voice_and_anchor_but_replaces_token(){
  let mut s=Speeches::default();let old=s.start(1,2,false,"虚构朗读".into(),"zh-CN");
  let active=s.active.as_mut().unwrap();active.anchor=[40,300,200,330];active.phase="error".into();active.paused=true;
  s.translation=None;s.resume(old.id).unwrap();let retry=s.active.clone().unwrap();
  assert_ne!(retry.id,old.id);assert_eq!(retry.text,old.text);assert_eq!(retry.voice,old.voice);assert_eq!(retry.anchor,[40,300,200,330]);assert!(!retry.paused);
  s.finish(old.id);assert!(s.get(retry.id).is_ok());s.finish(retry.id);assert!(s.resume(retry.id).is_err());
 }
}
