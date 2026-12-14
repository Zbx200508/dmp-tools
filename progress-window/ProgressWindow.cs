using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Collections.Generic;
using System.Windows.Forms;
using System.Web.Script.Serialization;

namespace AIProgress {
 public static class Launcher {
  public static void Run(string home,string taskId){
   var bytes=System.Security.Cryptography.SHA256.Create().ComputeHash(System.Text.Encoding.UTF8.GetBytes(home.ToLowerInvariant()));
   string key="Local\\AIProgress-"+BitConverter.ToString(bytes).Replace("-","");bool created;
   using(var mutex=new System.Threading.Mutex(true,key,out created)){
    if(!created)return;
    try{Application.Run(new ProgressForm(home,taskId));}finally{mutex.ReleaseMutex();}
   }
  }
 }
 public class ProgressForm : Form {
  readonly string home, requested;
  readonly Timer timer = new Timer();
  readonly Label title = new Label(), status = new Label(), amount = new Label(), percent = new Label(), message = new Label(), footer = new Label();
  readonly ProgressBar bar = new ProgressBar();
  readonly ComboBox selector = new ComboBox();
  readonly JavaScriptSerializer json = new JavaScriptSerializer();
  List<Dictionary<string,object>> tasks = new List<Dictionary<string,object>>();
  string selected = "";
  bool manualSelection=false;
  public ProgressForm(string folder, string taskId) {
   home=folder; requested=taskId??""; selected=requested;
   Text="任务进度"; ClientSize=new Size(540,328); MinimumSize=new Size(440,360); StartPosition=FormStartPosition.CenterScreen;
   BackColor=Color.FromArgb(247,249,245); Font=new Font("Microsoft YaHei UI",10); AutoScaleMode=AutoScaleMode.Dpi;
   MaximizeBox=false; FormBorderStyle=FormBorderStyle.FixedSingle;
   selector.SetBounds(30,18,480,28); selector.DropDownStyle=ComboBoxStyle.DropDownList; selector.Visible=false;
   selector.SelectedIndexChanged+=(s,e)=>{ if(selector.SelectedIndex>=0&&selector.SelectedIndex<tasks.Count){selected=TextOf(tasks[selector.SelectedIndex],"id");Render(tasks[selector.SelectedIndex]);} };
   selector.SelectionChangeCommitted+=(s,e)=>manualSelection=true;
   status.SetBounds(32,65,470,24); status.ForeColor=Color.FromArgb(103,133,75);
   title.SetBounds(30,98,480,55); title.Font=new Font(Font.FontFamily,15,FontStyle.Bold);title.ForeColor=Color.FromArgb(35,73,55);
   percent.SetBounds(27,164,220,55);percent.Font=new Font(Font.FontFamily,30);percent.ForeColor=title.ForeColor;
   amount.SetBounds(280,190,230,24);amount.TextAlign=ContentAlignment.MiddleRight;amount.ForeColor=Color.FromArgb(134,151,122);
   bar.SetBounds(32,228,476,12);bar.Minimum=0;bar.Maximum=100;
   message.SetBounds(30,253,480,38);message.ForeColor=Color.FromArgb(126,145,114);
   footer.SetBounds(30,300,480,22);footer.Text="关闭窗口后，任务会继续运行。";footer.TextAlign=ContentAlignment.MiddleCenter;footer.Font=new Font(Font.FontFamily,8);footer.ForeColor=Color.FromArgb(151,165,141);
   Controls.AddRange(new Control[]{selector,status,title,percent,amount,bar,message,footer});
   timer.Interval=1000;timer.Tick+=(s,e)=>LoadTasks();Shown+=(s,e)=>{LoadTasks();timer.Start();};FormClosed+=(s,e)=>timer.Dispose();
  }
  static string TextOf(Dictionary<string,object> d,string key){object x;return d.TryGetValue(key,out x)&&x!=null?Convert.ToString(x):"";}
  void LoadTasks(){
   try{
    var fresh=new List<Dictionary<string,object>>();var dir=Path.Combine(home,"tasks");
    if(Directory.Exists(dir))foreach(var file in Directory.GetFiles(dir,"*.json"))try{
     var item=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(file));
     if(TextOf(item,"version")=="1" && !String.IsNullOrEmpty(TextOf(item,"id")))fresh.Add(item);
    }catch { /* A single incomplete source must not hide other tasks. */ }
    fresh=fresh.OrderByDescending(x=>TextOf(x,"updatedAt")).ToList();
    if(requested.Length>0)fresh=fresh.Where(x=>TextOf(x,"id")==requested).ToList();
    var signature=String.Join("|",fresh.Select(x=>TextOf(x,"id")).ToArray());
    var previous=String.Join("|",tasks.Select(x=>TextOf(x,"id")).ToArray());tasks=fresh;
    if(signature!=previous){selector.Items.Clear();foreach(var item in tasks)selector.Items.Add(TextOf(item,"title"));}
    selector.Visible=requested.Length==0&&tasks.Count>1;
    if(tasks.Count==0){title.Text="等待任务开始";status.Text="";percent.Text="—";amount.Text="";message.Text="";return;}
    var active=tasks.Find(x=>TextOf(x,"id")==selected);
    if(!manualSelection&&requested.Length==0)active=tasks.Find(x=>new[]{"running","queued","waiting"}.Contains(TextOf(x,"status")))??tasks[0];
    if(active==null){active=tasks.Find(x=>new[]{"running","queued","waiting"}.Contains(TextOf(x,"status")))??tasks[0];selected=TextOf(active,"id");}
    selector.SelectedIndex=tasks.IndexOf(active);Render(active);
   }catch{status.Text="进度暂未更新";message.Text="请告诉AI帮你检查。";}
  }
  void Render(Dictionary<string,object> item){
   title.Text=TextOf(item,"title");var state=TextOf(item,"status");
   int owner;if(new[]{"running","queued"}.Contains(state)&&Int32.TryParse(TextOf(item,"ownerPid"),out owner))try{var process=System.Diagnostics.Process.GetProcessById(owner);if(process.HasExited)state="needs_attention";process.Dispose();}catch{state="needs_attention";}
   var names=new Dictionary<string,string>{{"queued","正在准备"},{"running","正在进行"},{"waiting","等待任务更新"},{"paused","已暂停"},{"needs_attention","暂时停住了"},{"completed","已完成"}};
   status.Text=names.ContainsKey(state)?names[state]:"等待更新";
   status.ForeColor=state=="needs_attention"?Color.FromArgb(161,117,57):Color.FromArgb(103,133,75);
   int done,total;Int32.TryParse(TextOf(item,"completed"),out done);
   bool known=Int32.TryParse(TextOf(item,"total"),out total)&&total>0;
   int ratio=known?(int)Math.Min(100,100.0*done/total):0;
   bar.Style=known?ProgressBarStyle.Continuous:state=="running"?ProgressBarStyle.Marquee:ProgressBarStyle.Continuous;bar.Value=ratio;
   percent.Text=known?ratio+"%":"—";amount.Text=known?"已处理 "+done+" / "+total:"";
   message.Text=state=="needs_attention"?"请告诉AI“任务卡住了，帮我检查一下”。":state=="completed"?"任务已完成，可回到对话查看结果。":state=="paused"?"需要继续时，告诉AI即可。":TextOf(item,"message");
  }
 }
}
