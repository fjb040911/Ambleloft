using System;
using System.IO;
using System.Windows.Forms;

class OfficeFixture {
    [STAThread] static void Main(string[] args) {
        var window=new Form {Text=args[0],Width=420,Height=260};
        var button=new Button {Text="登记办公事项",Left=60,Top=60,Width=200,Height=40};
        button.Click+=(sender,eventArgs)=>{button.Text="已登记";File.WriteAllText(args[1],"registered");};
        var summary=new TextBox {AccessibleName="办公摘要",Top=10,Left=60,Text="原始文本"};
        var password=new TextBox {AccessibleName="测试密码框",UseSystemPasswordChar=true,Top=110,Left=60};
        var readOnly=new TextBox {AccessibleName="测试只读框",ReadOnly=true,Top=150,Left=60};
        summary.TextChanged+=(s,e)=>File.WriteAllText(args[1]+".value",summary.Text);
        var timer=new Timer {Interval=100};
        timer.Tick+=(s,e)=>{
            if(File.Exists(args[1]+".edit")){
                File.Delete(args[1]+".edit");
                summary.Text="人工修改";
            }
        };
        window.Controls.AddRange(new Control[]{button,summary,password,readOnly});
        window.Shown+=(s,e)=>{File.WriteAllText(args[1]+".hwnd",window.Handle.ToInt64().ToString());timer.Start();};
        Application.Run(window);
    }
}
