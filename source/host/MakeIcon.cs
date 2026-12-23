using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

class MakeIcon {
    static PointF[] Points(params int[] coords) {
        var pts = new PointF[coords.Length/2];
        for(int i=0;i<pts.Length;i++) pts[i]=new PointF(coords[i*2],coords[i*2+1]);
        return pts;
    }
    static byte[] Render(int size) {
        using (var img = new Bitmap(size,size,PixelFormat.Format32bppArgb))
        using (Graphics g = Graphics.FromImage(img))
        using (var path = new GraphicsPath())
        using (var bg = new SolidBrush(Color.FromArgb(208,250,101)))
        using (var fg = new SolidBrush(Color.FromArgb(23,26,14)))
        using (var ms = new MemoryStream()) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.ScaleTransform(size/36f,size/36f);
            path.AddArc(1,1,20,20,180,90);
            path.AddArc(15,1,20,20,270,90);
            path.AddArc(15,15,20,20,0,90);
            path.AddArc(1,15,20,20,90,90);
            path.CloseFigure();
            g.FillPath(bg,path);
            g.FillPolygon(fg,Points(7,21,15,9,20,9,12,21));
            g.FillPolygon(fg,Points(12,27,24,9,29,9,17,27));
            g.FillPolygon(fg,Points(21,27,29,15,29,23,26,27));
            if(size==256)img.Save(ms,ImageFormat.Png);
            else{
                var stream=new BinaryWriter(ms);
                stream.Write(40);stream.Write(size);stream.Write(2*size);
                stream.Write((short)1);stream.Write((short)32);stream.Write(0);
                stream.Write(4*size*size);
                for(int k=0;k<4;k++)stream.Write(0);
                for(int y=size-1;y>=0;y--)for(int x=0;x<size;x++)stream.Write(img.GetPixel(x,y).ToArgb());
                stream.Write(new byte[4*((size+31)/32)*size]);stream.Flush();
            }
            return ms.ToArray();
        }
    }
    public static void Main() {
        int[] sizes = new int[]{16,20,24,32,40,48,64,96,128,256};
        List<byte[]> blocks = new List<byte[]>();
        using (var w = new BinaryWriter(File.Create(@"..\bin\Studio.ico"))) {
            w.Write((short)0);w.Write((short)1);w.Write((short)sizes.Length);
            int offset = 6 + 16*sizes.Length;
            foreach (int s in sizes) {
                byte[] bytes=Render(s);blocks.Add(bytes);
                w.Write((byte)s);w.Write((byte)s);w.Write((short)0);w.Write((short)1);w.Write((short)32);
                w.Write(bytes.Length);w.Write(offset);
                offset+=bytes.Length;
            }
            foreach(var b in blocks) w.Write(b);
        }
    }
}
