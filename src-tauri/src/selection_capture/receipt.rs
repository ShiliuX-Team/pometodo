//! Success receipts contain no task content and never control a newer selection.
use serde::Serialize;
#[derive(Clone, Copy)]
pub enum Kind { Create, Append }
impl Kind { pub fn floating_action(self) -> &'static str { match self { Self::Create=>"create",Self::Append=>"append" } } }
#[derive(Clone, Serialize)]
pub struct Receipt {
    pub id:u64,
    pub text:String,
    #[serde(skip)]
    pub anchor:[i32;4],
}
#[derive(Default)]
pub struct Receipts { next:u64, pending:Option<Receipt> }
impl Receipts {
    pub fn publish(&mut self, kind:Kind, count:usize, anchor:[i32;4]) -> Option<Receipt> {
        if count==0 { return None; }
        self.next=self.next.wrapping_add(1).max(1);
        let text=match kind { Kind::Create if count==1=>"已添加成功".into(),Kind::Create=>format!("已添加 {count} 项待办"),Kind::Append=>"已追加成功".into() };
        let receipt=Receipt{id:self.next,text,anchor};self.pending=Some(receipt.clone());Some(receipt)
    }
    pub fn snapshot(&self)->Option<Receipt>{self.pending.clone()}
    pub fn clear(&mut self){self.pending=None;}
    pub fn dismiss(&mut self,id:u64)->bool{if self.pending.as_ref().is_some_and(|p|p.id==id){self.clear();true}else{false}}
}
#[cfg(test)]mod tests {
 use super::*;
 #[test]fn old_timer_cannot_dismiss_a_new_receipt_or_selection(){
  let mut receipts=Receipts::default();let first=receipts.publish(Kind::Create,2,[0;4]).unwrap();
  receipts.clear();assert!(!receipts.dismiss(first.id));
  let next=receipts.publish(Kind::Append,1,[0;4]).unwrap();assert_ne!(first.id,next.id);
  assert!(!receipts.dismiss(first.id));assert_eq!(receipts.snapshot().unwrap().id,next.id);assert!(receipts.dismiss(next.id));
 }
 #[test]fn receipt_has_no_task_content_and_empty_writes_have_no_success(){
  let mut receipts=Receipts::default();assert!(receipts.publish(Kind::Create,0,[0;4]).is_none());
  let saved=receipts.publish(Kind::Create,2,[1,2,3,4]).unwrap();let json=serde_json::to_value(saved).unwrap();
  assert_eq!(json["text"],"已添加 2 项待办");assert_eq!(json.as_object().unwrap().len(),2);
 }
}
