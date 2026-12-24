# Reads a KataGo .bin.gz (version 8) and writes the layers in file order: python3 export.py in out [float|half|int8]
import gzip,sys,struct,re
import numpy as np
d=gzip.open(sys.argv[1]).read(); p=0; mode=sys.argv[3]; out=[]; layers=[]
def tok():
    global p
    while d[p] in b' \n\r\t': p+=1
    s=p
    while d[p] not in b' \n\r\t': p+=1
    return d[s:p].decode()
def fl(n):
    global p
    p=d.index(b'@BIN@',p)+5; a=np.frombuffer(d[p:p+4*n],'<f4'); p+=4*n; return a.astype(np.float32)
def emit(a,axis_out):  # a: 2-D [rows, oc]; int8 with one scale per output channel
    a=a.astype(np.float32)
    if mode=='float': out.append(a.tobytes()); return
    if mode=='half': b=a.astype('<f2').tobytes(); out.append(b+b'\0'*(-len(b)%4)); return
    s=np.abs(a).max(0)/127; s[s==0]=1
    out.append(s.astype('<f4').tobytes()); b=np.round(a/s).astype(np.int8).tobytes(); out.append(b+b'\0'*(-len(b)%4))
def conv():
    n=tok(); y,x,ic,oc,_,_=[int(tok()) for _ in range(6)]; w=fl(y*x*ic*oc).reshape(y*x*ic,oc)
    layers.append(('conv',n,y,x,ic,oc)); out.append(struct.pack('<iiii',y,ic,oc,0)); emit(w,1)
def bn():
    n=tok(); c=int(tok()); e=float(tok()); hs=int(tok()); hb=int(tok()); m=fl(c); v=fl(c); s=fl(c) if hs else np.ones(c,'f4'); b=fl(c) if hb else np.zeros(c,'f4')
    ms=s/np.sqrt(v+e); mb=b-ms*m; layers.append(('bn',n,c)); out.append(struct.pack('<i',c)); out.append(ms.astype('<f4').tobytes()); out.append(mb.astype('<f4').tobytes())
def act(): tok()
def mm(): 
    n=tok(); i=int(tok()); o=int(tok()); w=fl(i*o).reshape(i,o); layers.append(('mm',n,i,o)); out.append(struct.pack('<ii',i,o)); out.append(w.astype('<f4').tobytes())
def mb(): n=tok(); c=int(tok()); w=fl(c); out.append(struct.pack('<i',c)); out.append(w.astype('<f4').tobytes())
name=tok(); ver=int(tok()); nin=int(tok()); ng=int(tok()); assert (ver,nin,ng)==(8,22,19),(ver,nin,ng)
tok(); nb,c,mid,reg,dil,gp=[int(tok()) for _ in range(6)]
out.append(struct.pack('<iiii',0x4B474F31,{'float':0,'int8':1,'half':2}[mode],nb,c)); conv(); mm(); kinds=[]
for b in range(nb):
    k=tok(); tok(); kinds.append(k); out.append(struct.pack('<i',1 if k=='gpool_block' else 0))
    if k=='gpool_block': bn();act();conv();conv();bn();act();mm();bn();act();conv()
    elif k=='ordinary_block': bn();act();conv();bn();act();conv()
    else: raise Exception(k)
bn();act()
tok(); conv();conv();bn();act();mm();bn();act();conv();mm()
tok(); conv();bn();act();mm();mb();act();mm();mb();mm();mb();conv()
b=b''.join(out); open(sys.argv[2],'wb').write(b); print(name,nb,c,kinds,len(b),'gz',len(gzip.compress(b,9)),'left',len(d)-p)
