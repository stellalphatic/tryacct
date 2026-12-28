#define _GNU_SOURCE
#include "tryacct.h"
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/fs.h>
#include <signal.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mount.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define PATHLEN 4096
static volatile sig_atomic_t stop_signal;
static void on_signal(int sig) { stop_signal = sig; }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC,&t); return t.tv_sec+t.tv_nsec/1e9; }
static long long epoch_ms(void) { struct timespec t; clock_gettime(CLOCK_REALTIME,&t); return (long long)t.tv_sec*1000+t.tv_nsec/1000000; }
static void jsonstr(FILE *f,const char *s) { fputc('"',f); for (;*s;s++) { unsigned char c=(unsigned char)*s; if(c=='"'||c=='\\'){fputc('\\',f);fputc(c,f);}else if(c=='\n')fputs("\\n",f);else if(c=='\r')fputs("\\r",f);else if(c=='\t')fputs("\\t",f);else if(c<32)fprintf(f,"\\u%04x",c);else fputc(c,f);} fputc('"',f); }
static void nullable(FILE *f,long long n) { if(n<0)fputs("null",f);else fprintf(f,"%lld",n); }
static int mkdirs(const char *p) { char b[PATHLEN]; if(strlen(p)>=sizeof b)return -1;strcpy(b,p);for(char *q=b+1;*q;q++)if(*q=='/'){*q=0;if(mkdir(b,0700)&&errno!=EEXIST)return -1;*q='/';}return mkdir(b,0700)&&errno!=EEXIST?-1:0; }
static int path_join(char *out,size_t n,const char *a,const char *b){size_t x=strlen(a),y=strlen(b);if(x+y+2>n)return -1;memcpy(out,a,x);out[x]='/';memcpy(out+x+1,b,y+1);return 0;}
static int state_path(char *out,size_t n,const char *suffix){const char *base=getenv("XDG_STATE_HOME");char b[PATHLEN];if(!base||!*base){const char *home=getenv("HOME");if(!home)return -1;snprintf(b,sizeof b,"%s/.local/state",home);base=b;}return snprintf(out,n,"%s/tryacct/%s",base,suffix)>=(int)n?-1:0;}
static int safe_name(const char *s){if(!*s||strlen(s)>100||strstr(s,".."))return 0;for(;*s;s++)if(!isalnum((unsigned char)*s)&&*s!='-'&&*s!='_')return 0;return 1;}
static int safe_path(const char *s){return s&&*s&&!strstr(s,"..");}
static int readnum(const char *path,const char *key,long long *out){FILE *f=fopen(path,"r");if(!f)return -1;char line[256];int found=-1;while(fgets(line,sizeof line,f)){if(!key||!strncmp(line,key,strlen(key))){char *p=line+(key?strlen(key):0);while(*p&&isspace((unsigned char)*p))p++;if(sscanf(p,"%lld",out)==1)found=0;break;}}fclose(f);return found;}
static long long memavailable(void){FILE *f=fopen("/proc/meminfo","r");if(!f)return -1;char k[80];long long v;while(fscanf(f,"%79s %lld %*s",k,&v)==2){if(!strcmp(k,"MemAvailable:")){fclose(f);return v*1024;}}fclose(f);return -1;}
static double psi_avg10(void){FILE *f=fopen("/proc/pressure/memory","r");if(!f)return -1;char b[512];double v=-1;if(fgets(b,sizeof b,f)){char *p=strstr(b,"avg10=");if(p)v=atof(p+6);}fclose(f);return v;}
static int copy_file(const char *src,const char *dst,int *reflink,int *cloned){int a=open(src,O_RDONLY|O_CLOEXEC),b=-1;if(a<0)return -1;struct stat st;if(fstat(a,&st))goto fail;b=open(dst,O_WRONLY|O_CREAT|O_TRUNC|O_CLOEXEC,st.st_mode&0777);if(b<0)goto fail;if(*reflink){if(ioctl(b,FICLONE,a))goto fail;if(cloned)*cloned=1;close(a);close(b);return 0;}char buf[65536];ssize_t nr;while((nr=read(a,buf,sizeof buf))>0){for(ssize_t off=0;off<nr;){ssize_t nw=write(b,buf+off,(size_t)(nr-off));if(nw<0)goto fail;off+=nw;}}if(nr<0)goto fail;close(a);close(b);return 0;fail:if(a>=0)close(a);if(b>=0)close(b);return -1;}
static int copy_tree(const char *src,const char *dst,int *reflink,int *cloned){struct stat st;if(lstat(src,&st))return -1;if(S_ISDIR(st.st_mode)){if(mkdir(dst,st.st_mode&0777)&&errno!=EEXIST)return -1;DIR *d=opendir(src);if(!d)return -1;struct dirent *e;int rc=0;while((e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char a[PATHLEN],b[PATHLEN];if(snprintf(a,sizeof a,"%s/%s",src,e->d_name)>=(int)sizeof a||snprintf(b,sizeof b,"%s/%s",dst,e->d_name)>=(int)sizeof b||copy_tree(a,b,reflink,cloned)){rc=-1;break;}}closedir(d);return rc;}if(S_ISREG(st.st_mode))return copy_file(src,dst,reflink,cloned);if(S_ISLNK(st.st_mode)){char target[PATHLEN];ssize_t n=readlink(src,target,sizeof target-1);if(n<0)return -1;target[n]=0;return symlink(target,dst);}return -1;}
static int remove_tree(const char *path){struct stat st;if(lstat(path,&st))return -1;if(!S_ISDIR(st.st_mode))return unlink(path);DIR *d=opendir(path);if(!d)return -1;struct dirent *e;int rc=0;while((e=readdir(d))){if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;char p[PATHLEN];if(snprintf(p,sizeof p,"%s/%s",path,e->d_name)>=(int)sizeof p||remove_tree(p)){rc=-1;break;}}closedir(d);return rc?rc:rmdir(path);}
static int overlay_mount(const char *src,const char *dst,const char *name){
    char base[PATHLEN],upper[PATHLEN],work[PATHLEN],opts[PATHLEN*3];
    if(strpbrk(src,",:\\")||state_path(base,sizeof base,"overlay")||
       path_join(upper,sizeof upper,base,name)||mkdirs(upper)||
       path_join(work,sizeof work,upper,"work")||mkdirs(work))return -1;
    char layer[PATHLEN];if(path_join(layer,sizeof layer,upper,"upper")||mkdirs(layer))return -1;
    if(mkdir(dst,0700))return -1;
    if(snprintf(opts,sizeof opts,"lowerdir=%s,upperdir=%s,workdir=%s",src,layer,work)>=(int)sizeof opts||
       mount("overlay",dst,"overlay",0,opts)){rmdir(dst);remove_tree(upper);return -1;}
    return 0;
}
static int cmd_fork(int argc,char **argv){
    if(argc!=5||strcmp(argv[3],"--name")||!safe_name(argv[4])){fprintf(stderr,"usage: tryacct fork SOURCE --name NAME\n");return 2;}
    char root[PATHLEN],dst[PATHLEN],meta[PATHLEN],src[PATHLEN];
    if(!realpath(argv[2],src)){perror("source");return 4;}
    struct stat st;if(stat(src,&st)||!S_ISDIR(st.st_mode))return 4;
    if(state_path(root,sizeof root,"workspaces")||mkdirs(root)||path_join(dst,sizeof dst,root,argv[4]))return 4;
    if(!access(dst,F_OK)){fprintf(stderr,"workspace exists\n");return 4;}
    int rf=1,used_reflink=0;const char *backend="reflink";
    if(copy_tree(src,dst,&rf,&used_reflink)){
        if(!access(dst,F_OK)&&remove_tree(dst))return 4;
        if(overlay_mount(src,dst,argv[4])){
            fputs("overlay mount unavailable; using copy fallback\n",stderr);
            backend="copy";rf=0;
            if(copy_tree(src,dst,&rf,&used_reflink)){if(!access(dst,F_OK))remove_tree(dst);perror("fork");return 4;}
        }else backend="overlay";
    }
    if(!used_reflink&&!strcmp(backend,"reflink"))backend="copy";
    if(path_join(meta,sizeof meta,dst,".tryacct-workspace.json"))return 4;
    FILE *f=fopen(meta,"w");if(!f)return 4;
    fputs("{\"backend\":",f);jsonstr(f,backend);fputs(",\"source\":",f);jsonstr(f,src);fputs("}\n",f);
    if(fclose(f))return 4;
    printf("%s (%s)\n",dst,backend);return 0;
}
static int cmd_drop(int argc,char **argv){
    if(argc!=3||!safe_name(argv[2]))return 2;
    char root[PATHLEN],p[PATHLEN],meta[PATHLEN],layer[PATHLEN];
    if(state_path(root,sizeof root,"workspaces")||path_join(p,sizeof p,root,argv[2])||
       path_join(meta,sizeof meta,p,".tryacct-workspace.json"))return 4;
    int overlay=0;FILE *f=fopen(meta,"r");if(f){char b[256];if(fgets(b,sizeof b,f)&&strstr(b,"\"overlay\""))overlay=1;fclose(f);}
    if(overlay&&umount2(p,MNT_DETACH)){perror("unmount overlay");return 4;}
    if(remove_tree(p)){perror("drop");return 4;}
    if(overlay&&state_path(root,sizeof root,"overlay")==0&&path_join(layer,sizeof layer,root,argv[2])==0)
        remove_tree(layer);
    return 0;
}
static int cgroup_parent(char *out,size_t n){
    const char *override=getenv("TRYACCT_CGROUP_PARENT");
    if(override&&*override){char real[PATHLEN];if(!realpath(override,real)||strncmp(real,"/sys/fs/cgroup/",15))return -1;return snprintf(out,n,"%s",real)>=(int)n?-1:0;}
    FILE *f=fopen("/proc/self/cgroup","r");if(!f)return -1;
    char line[PATHLEN];int ok=fgets(line,sizeof line,f)!=NULL;fclose(f);if(!ok)return -1;
    char *p=strstr(line,"::");if(!p)return -1;p+=2;p[strcspn(p,"\n")]=0;
    if(strstr(p,".."))return -1;
    return snprintf(out,n,"/sys/fs/cgroup%s",p)>=(int)n?-1:0;
}
static int cgroup_probe(void){
    char base[PATHLEN],p[PATHLEN],file[PATHLEN];
    if(cgroup_parent(base,sizeof base)||snprintf(p,sizeof p,"%s/tryacct-probe-%ld",base,(long)getpid())>=(int)sizeof p||mkdir(p,0700))return 0;
    int ok=path_join(file,sizeof file,p,"memory.current")==0&&access(file,R_OK)==0&&
           path_join(file,sizeof file,p,"cpu.stat")==0&&access(file,R_OK)==0;
    rmdir(p);return ok;
}
static int helper_path(char *out,size_t n){char exe[PATHLEN];ssize_t k=readlink("/proc/self/exe",exe,sizeof exe-1);if(k<0)return -1;exe[k]=0;char *slash=strrchr(exe,'/');if(!slash)return -1;*slash=0;return snprintf(out,n,"%s/src/microvm.py",exe)>=(int)n?-1:0;}
static int helper_probe(char *reason,size_t n,int *firecracker){
    int fd[2];char helper[PATHLEN],b[2048];
    if(helper_path(helper,sizeof helper)||access(helper,R_OK)){snprintf(reason,n,"microVM helper missing");return 0;}
    if(pipe(fd))return 0;
    pid_t pid=fork();if(pid==0){close(fd[0]);dup2(fd[1],STDOUT_FILENO);close(fd[1]);execlp("python3","python3",helper,"probe",NULL);_exit(127);}
    close(fd[1]);if(pid<0){close(fd[0]);return 0;}
    ssize_t k=read(fd[0],b,sizeof b-1);close(fd[0]);waitpid(pid,NULL,0);
    if(k<=0)return 0;
    b[k]=0;
    char *p=strstr(b,"\"reason\": \"");if(p){p+=11;size_t j=0;while(*p&&*p!='"'&&j<n-1)reason[j++]=*p++;reason[j]=0;}
    *firecracker=strstr(b,"\"firecracker\": true")!=NULL;
    return strstr(b,"\"available\": true")!=NULL;
}
static int probe(void){
    int cg=access("/sys/fs/cgroup/cgroup.controllers",R_OK)==0,writecg=cg&&cgroup_probe();
    int kvm=access("/dev/kvm",R_OK|W_OK)==0,fc=0,overlay=0;
    char reason[256]="microVM configuration unavailable";int micro=helper_probe(reason,sizeof reason,&fc);
    char p[PATHLEN];if(state_path(p,sizeof p,"workspaces")||mkdirs(p))return 4;
    char src[PATHLEN],dst[PATHLEN],suffix[64];
    snprintf(suffix,sizeof suffix,".probe-source-%ld",(long)getpid());if(path_join(src,sizeof src,p,suffix))return 4;
    snprintf(suffix,sizeof suffix,".probe-dest-%ld",(long)getpid());if(path_join(dst,sizeof dst,p,suffix))return 4;
    int a=open(src,O_WRONLY|O_CREAT|O_EXCL,0600),b=-1,rf=0;
    if(a>=0){if(write(a,"x",1)!=1){close(a);unlink(src);return 4;}close(a);a=open(src,O_RDONLY);b=open(dst,O_WRONLY|O_CREAT|O_EXCL,0600);if(a>=0&&b>=0&&ioctl(b,FICLONE,a)==0)rf=1;}
    if(a>=0)close(a);
    if(b>=0)close(b);
    unlink(src);unlink(dst);
    snprintf(suffix,sizeof suffix,".probe-lower-%ld",(long)getpid());if(path_join(src,sizeof src,p,suffix))return 4;
    snprintf(suffix,sizeof suffix,".probe-mount-%ld",(long)getpid());if(path_join(dst,sizeof dst,p,suffix))return 4;
    if(mkdir(src,0700)==0){if(overlay_mount(src,dst,suffix)==0){overlay=1;umount2(dst,MNT_DETACH);rmdir(dst);char base[PATHLEN],layer[PATHLEN];if(state_path(base,sizeof base,"overlay")==0&&path_join(layer,sizeof layer,base,suffix)==0)remove_tree(layer);}rmdir(src);}
    printf("{\"linux\":true,\"cgroupV2\":%s,\"cgroupWritable\":%s,\"reflink\":%s,\"overlay\":%s,\"copy\":true,\"memoryPeak\":%s,\"memoryPsi\":%s,\"kvm\":%s,\"firecracker\":%s,\"microvmAvailable\":%s,\"microvmReason\":",cg?"true":"false",writecg?"true":"false",rf?"true":"false",overlay?"true":"false",access("/sys/fs/cgroup/memory.peak",R_OK)==0?"true":"false",access("/proc/pressure/memory",R_OK)==0?"true":"false",kvm?"true":"false",fc?"true":"false",micro?"true":"false");
    jsonstr(stdout,reason);puts(",\"dashboard\":\"build with npm run build in dashboard\"}");return 0;
}
static long long proc_metrics(pid_t group,long long *rss,long long *pids,FILE *trace){DIR *d=opendir("/proc");if(!d)return -1;struct dirent *e;long long ticks=0;*rss=0;*pids=0;int snapshot=0;while((e=readdir(d))){if(!isdigit((unsigned char)e->d_name[0]))continue;pid_t pid=(pid_t)atoi(e->d_name);if(getpgid(pid)!=group)continue;char path[128],b[4096];snprintf(path,sizeof path,"/proc/%d/stat",pid);FILE *f=fopen(path,"r");if(!f)continue;if(!fgets(b,sizeof b,f)){fclose(f);continue;}fclose(f);char *r=strrchr(b,')');if(!r)continue;char comm[128]={0};char *l=strchr(b,'(');if(l&&r-l<128){memcpy(comm,l+1,(size_t)(r-l-1));comm[r-l-1]=0;}long long ppid=0,ut=0,st=0,prss=0;char *tok=strtok(r+2," ");int field=3;while(tok){if(field==4)ppid=atoll(tok);if(field==14)ut=atoll(tok);if(field==15)st=atoll(tok);if(field==24)prss=atoll(tok);tok=strtok(NULL," ");field++;}ticks+=ut+st;*rss+=prss*sysconf(_SC_PAGESIZE);(*pids)++;if(trace&&snapshot++<32){fprintf(trace,"{\"type\":\"process\",\"timeMs\":%lld,\"pid\":%d,\"ppid\":%lld,\"comm\":",epoch_ms(),pid,ppid);jsonstr(trace,comm);fputs(",\"rssBytes\":",trace);nullable(trace,prss>=0?prss*sysconf(_SC_PAGESIZE):-1);fputs("}\n",trace);}}closedir(d);return ticks*1000000000LL/sysconf(_SC_CLK_TCK);}
static int adopted_children(pid_t leader,int sig){DIR *d=opendir("/proc");if(!d)return 0;struct dirent *e;int count=0;while((e=readdir(d))){if(!isdigit((unsigned char)e->d_name[0]))continue;pid_t pid=(pid_t)atoi(e->d_name);if(pid==leader||pid==getpid())continue;char path[128],b[4096];snprintf(path,sizeof path,"/proc/%d/stat",pid);FILE *f=fopen(path,"r");if(!f)continue;int ok=fgets(b,sizeof b,f)!=NULL;fclose(f);if(!ok)continue;char *r=strrchr(b,')');if(!r)continue;char state=0;long ppid=0;if(sscanf(r+2,"%c %ld",&state,&ppid)!=2)continue;if(ppid==getpid()){count++;if(sig)kill(pid,sig);}}closedir(d);return count;}
static long long cgroup_value(const char *cg,const char *file,const char *key){char p[PATHLEN];snprintf(p,sizeof p,"%s/%s",cg,file);long long v=-1;readnum(p,key,&v);return v;}
static int cgroup_io(const char *cg,long long *rd,long long *wr){
    char path[PATHLEN],line[512];if(snprintf(path,sizeof path,"%s/io.stat",cg)>=(int)sizeof path)return -1;
    FILE *f=fopen(path,"r");if(!f)return -1;
    long long a=0,b=0;int found=0;
    while(fgets(line,sizeof line,f)){
        char *p=line;
        while((p=strstr(p,"rbytes="))){if(p==line||isspace((unsigned char)p[-1])){a+=atoll(p+7);found=1;}p+=7;}
        p=line;
        while((p=strstr(p,"wbytes="))){if(p==line||isspace((unsigned char)p[-1])){b+=atoll(p+7);found=1;}p+=7;}
    }
    fclose(f);if(!found)return -1;*rd=a;*wr=b;return 0;
}
static int proc_io(pid_t group,long long *rd,long long *wr){
    DIR *d=opendir("/proc");if(!d)return -1;
    struct dirent *e;long long a=0,b=0;int found=0;
    while((e=readdir(d))){
        if(!isdigit((unsigned char)e->d_name[0]))continue;
        pid_t pid=(pid_t)atoi(e->d_name);if(getpgid(pid)!=group)continue;
        char path[128];snprintf(path,sizeof path,"/proc/%d/io",pid);
        long long x,y;if(readnum(path,"read_bytes:",&x)||readnum(path,"write_bytes:",&y))continue;
        a+=x;b+=y;found=1;
    }
    closedir(d);if(!found)return -1;*rd=a;*wr=b;return 0;
}
static void event(FILE *f,const char *name,const char *reason){if(!f)return;fprintf(f,"{\"type\":\"event\",\"timeMs\":%lld,\"event\":",epoch_ms());jsonstr(f,name);if(reason){fputs(",\"reason\":",f);jsonstr(f,reason);}fputs("}\n",f);fflush(f);}
struct result { char id[80],backend[16],status[32],method[32],enforcement[32],trace[PATHLEN],workspace[128],workspace_backend[24],command[4096];int exit_code,leftovers,samples,dropped,cpu_limit,pids_limit,timeout;long long wall,cpu,peak,anon,io_read,io_write,max_pids,memory_limit;};
static void set_command(struct result *r,int argc,char **argv,int start){FILE *f=fmemopen(r->command,sizeof r->command,"w");if(!f){strcpy(r->command,"null");return;}fputc('[',f);for(int n=start;n<argc;n++){if(n>start)fputc(',',f);jsonstr(f,argv[n]);}fputc(']',f);if(fclose(f)||!r->command[0]||r->command[strlen(r->command)-1]!=']')strcpy(r->command,"null");}
static void write_header(FILE *trace,const struct result *r,const char *host,int *written){if(!trace||*written)return;fputs("{\"type\":\"header\",\"attemptId\":",trace);jsonstr(trace,r->id);fputs(",\"backend\":",trace);jsonstr(trace,r->backend);fprintf(trace,",\"sampleIntervalMs\":%d,\"host\":",TRYACCT_SAMPLE_MS);jsonstr(trace,host);fputs(",\"measurementMethod\":",trace);jsonstr(trace,r->method);fputs("}\n",trace);fflush(trace);*written=1;}
static void ledger(FILE *f,const struct result *r){fputs("{\"schemaVersion\":1,\"attemptId\":",f);jsonstr(f,r->id);fputs(",\"backend\":",f);jsonstr(f,r->backend);fputs(",\"status\":",f);jsonstr(f,r->status);fprintf(f,",\"exitCode\":%d,\"leftoverCount\":%d,\"wallTimeMs\":",r->exit_code,r->leftovers);nullable(f,r->wall);fputs(",\"cpuTimeNs\":",f);nullable(f,r->cpu);fputs(",\"peakMemoryBytes\":",f);nullable(f,r->peak);fputs(",\"anonMemoryBytes\":",f);nullable(f,r->anon);fputs(",\"ioReadBytes\":",f);nullable(f,r->io_read);fputs(",\"ioWriteBytes\":",f);nullable(f,r->io_write);fputs(",\"peakPids\":",f);nullable(f,r->max_pids);fputs(",\"measurementMethod\":",f);jsonstr(f,r->method);fputs(",\"enforcement\":",f);jsonstr(f,r->enforcement);fputs(",\"workspace\":",f);jsonstr(f,r->workspace);fputs(",\"workspaceBackend\":",f);jsonstr(f,r->workspace_backend);fputs(",\"tracePath\":",f);jsonstr(f,r->trace);fprintf(f,",\"sampleIntervalMs\":%d,\"observability\":{\"sampleCount\":%d,\"droppedSamples\":%d},\"command\":%s,\"memoryLimitBytes\":",TRYACCT_SAMPLE_MS,r->samples,r->dropped,r->command[0]?r->command:"null");nullable(f,r->memory_limit>0?r->memory_limit:-1);fputs(",\"cpuLimit\":",f);nullable(f,r->cpu_limit>0?r->cpu_limit:-1);fputs(",\"pidsLimit\":",f);nullable(f,r->pids_limit>0?r->pids_limit:-1);fputs(",\"timeoutSeconds\":",f);nullable(f,r->timeout>0?r->timeout:-1);fputs("}\n",f);}
static int save_result(const struct result *r){FILE *f=fopen("tryacct-ledger.json","w");if(!f){perror("ledger");return -1;}ledger(f,r);if(fclose(f))return -1;char dir[PATHLEN],path[PATHLEN];if(state_path(dir,sizeof dir,"attempts")||mkdirs(dir))return -1;if(path_join(path,sizeof path,dir,r->id))return -1;if(mkdirs(path))return -1;char dst[PATHLEN];if(path_join(dst,sizeof dst,path,"ledger.json"))return -1;int rf=0;if(copy_file("tryacct-ledger.json",dst,&rf,NULL))return -1;if(path_join(dst,sizeof dst,path,"trace.jsonl"))return -1;if(access(r->trace,R_OK)==0&&copy_file(r->trace,dst,&rf,NULL))return -1;return 0;}
static int write_limit(const char *cg,const char *file,const char *value){char p[PATHLEN];snprintf(p,sizeof p,"%s/%s",cg,file);FILE *f=fopen(p,"w");if(!f)return -1;int rc=fputs(value,f)<0?-1:0;if(fclose(f))rc=-1;return rc;}
static int write_pid(const char *cg,pid_t pid){char s[64];snprintf(s,sizeof s,"%d",pid);return write_limit(cg,"cgroup.procs",s);}
static void cgroup_kill(const char *cg){write_limit(cg,"cgroup.kill","1");}
static int run(int argc,char **argv){
    const char *backend="process",*workspace="",*tracepath="tryacct-trace.jsonl";
    long long memory=0;
    int cpus=0,pids=0,timeout=0,requirecg=0,i=2;
    for(;i<argc;i++){
        if(!strcmp(argv[i],"--")){i++;break;}
        if(!strcmp(argv[i],"--require-cgroup")){requirecg=1;continue;}
        if(i+1>=argc)return 2;
        const char *key=argv[i],*value=argv[++i];
        if(!strcmp(key,"--backend"))backend=value;
        else if(!strcmp(key,"--workspace"))workspace=value;
        else if(!strcmp(key,"--trace"))tracepath=value;
        else if(!strcmp(key,"--memory"))memory=atoll(value);
        else if(!strcmp(key,"--cpus"))cpus=atoi(value);
        else if(!strcmp(key,"--pids"))pids=atoi(value);
        else if(!strcmp(key,"--timeout"))timeout=atoi(value);
        else return 2;
    }
    if(i>=argc||!safe_path(tracepath)||(*workspace&&!safe_name(workspace))||
       (strcmp(backend,"process")&&strcmp(backend,"microvm"))||
       memory<0||cpus<0||pids<0||timeout<0)return 2;
    struct result r={.exit_code=4,.wall=-1,.cpu=-1,.peak=-1,.anon=-1,
                     .io_read=-1,.io_write=-1,.max_pids=-1,.memory_limit=memory,
                     .cpu_limit=cpus,.pids_limit=pids,.timeout=timeout};
    set_command(&r,argc,argv,i);
    snprintf(r.id,sizeof r.id,"%lld-%ld",epoch_ms(),(long)getpid());
    snprintf(r.backend,sizeof r.backend,"%s",backend);
    strcpy(r.status,"infra-error");
    strcpy(r.method,!strcmp(backend,"microvm")?"microvm-runtime":"proc-rusage");
    strcpy(r.enforcement,"none");
    snprintf(r.trace,sizeof r.trace,"%s",tracepath);
    snprintf(r.workspace,sizeof r.workspace,"%s",workspace);
    strcpy(r.workspace_backend,"none");
    FILE *trace=fopen(tracepath,"w");
    if(!trace){perror("trace");return 4;}
    char host[256]="unknown";
    gethostname(host,sizeof host-1);
    int header_written=0;
    char cg[PATHLEN]="";int cg_ok=0;
    if(!strcmp(backend,"microvm")){
        char helper[PATHLEN],s[64];
        if(helper_path(helper,sizeof helper)||access(helper,R_OK))goto infra;
        fclose(trace);
        setenv("TRYACCT_ATTEMPT_ID",r.id,1);setenv("TRYACCT_TRACE",tracepath,1);
        setenv("TRYACCT_WORKSPACE",workspace,1);
        snprintf(s,sizeof s,"%d",timeout);setenv("TRYACCT_TIMEOUT",s,1);
        snprintf(s,sizeof s,"%lld",memory);setenv("TRYACCT_MEMORY",s,1);
        snprintf(s,sizeof s,"%d",cpus);setenv("TRYACCT_CPUS",s,1);
        snprintf(s,sizeof s,"%d",pids);setenv("TRYACCT_PIDS",s,1);
        setenv("TRYACCT_REQUIRE_CGROUP",requirecg?"1":"0",1);
        size_t count=(size_t)(argc-i);char **args=calloc(count+4,sizeof *args);
        if(!args)return 4;
        args[0]="python3";args[1]=helper;args[2]="run";
        for(size_t j=0;j<count;j++)args[j+3]=argv[i+j];
        execvp("python3",args);
        perror("python3");
        trace=fopen(tracepath,"a");event(trace,"error","microVM helper launch failed");if(trace)fclose(trace);
        save_result(&r);return 4;
    }
    char workdir[PATHLEN];
    if(*workspace){
        if(state_path(workdir,sizeof workdir,"workspaces"))goto infra;
        size_t len=strlen(workdir);
        if(len+strlen(workspace)+2>=sizeof workdir)goto infra;
        workdir[len++]='/';strcpy(workdir+len,workspace);
        struct stat st;
        if(stat(workdir,&st)||!S_ISDIR(st.st_mode)){
            fputs("workspace not found\n",stderr);goto infra;
        }
        char meta[PATHLEN];if(path_join(meta,sizeof meta,workdir,".tryacct-workspace.json"))goto infra;
        FILE *mf=fopen(meta,"r");
        if(mf){char b[256];if(fgets(b,sizeof b,mf))strcpy(r.workspace_backend,
             strstr(b,"\"backend\":\"reflink\"")?"reflink":strstr(b,"\"backend\":\"overlay\"")?"overlay":"copy");fclose(mf);}
    }
    long long avail=memavailable();double psi=psi_avg10();
    if((avail>=0&&avail<268435456LL+memory)||(psi>=50.0)){
        strcpy(r.status,"admission-refused");r.exit_code=3;
        write_header(trace,&r,host,&header_written);
        event(trace,"admission-refused","memory reserve or PSI threshold exceeded");
        fclose(trace);save_result(&r);return 3;
    }
    char cgbase[PATHLEN];
    if(access("/sys/fs/cgroup/cgroup.controllers",R_OK)==0&&cgroup_parent(cgbase,sizeof cgbase)==0){
        char cgname[64];snprintf(cgname,sizeof cgname,"tryacct-%ld",(long)getpid());
        if(path_join(cg,sizeof cg,cgbase,cgname)==0&&mkdir(cg,0700)==0){
            cg_ok=1;char s[80];
            char metric[PATHLEN];
            if(path_join(metric,sizeof metric,cg,"memory.current")||access(metric,R_OK))cg_ok=0;
            if(memory){snprintf(s,sizeof s,"%lld",memory);if(write_limit(cg,"memory.max",s))cg_ok=0;}
            if(cpus){snprintf(s,sizeof s,"%d 100000",cpus*100000);if(write_limit(cg,"cpu.max",s))cg_ok=0;}
            if(pids){snprintf(s,sizeof s,"%d",pids);if(write_limit(cg,"pids.max",s))cg_ok=0;}
            if(!cg_ok)rmdir(cg);
        }
    }
    if(requirecg&&!cg_ok){write_header(trace,&r,host,&header_written);event(trace,"error","cgroup unavailable");fclose(trace);save_result(&r);return 4;}
    if(cg_ok){strcpy(r.method,"cgroup-v2");strcpy(r.enforcement,"cgroup-v2");}
    if(prctl(PR_SET_CHILD_SUBREAPER,1))goto infra;
    int gate[2];if(pipe2(gate,O_CLOEXEC))goto infra;
    double start=now();
    pid_t pid=fork();
    if(pid<0){close(gate[0]);close(gate[1]);goto infra;}
    if(pid==0){
        close(gate[1]);setpgid(0,0);char ch;
        if(read(gate[0],&ch,1)!=1)_exit(127);
        close(gate[0]);
        if(*workspace&&chdir(workdir))_exit(127);
        execvp(argv[i],argv+i);_exit(127);
    }
    close(gate[0]);setpgid(pid,pid);
    if(cg_ok&&write_pid(cg,pid)){
        cg_ok=0;strcpy(r.method,"proc-rusage");strcpy(r.enforcement,"none");
        rmdir(cg);
    }
    write_header(trace,&r,host,&header_written);
    event(trace,"start",NULL);
    if(write(gate[1],"x",1)!=1)kill(pid,SIGKILL);
    close(gate[1]);event(trace,"exec",NULL);
    int status=0,timed=0;struct rusage ru={0};
    long long peakrss=-1,peakpids=-1,cpu=-1,io_rd=-1,io_wr=-1;
    long long initial_oom=cg_ok?cgroup_value(cg,"memory.events","oom_kill "):-1;
    double last_sample=now();
    for(;;){
        pid_t waited=wait4(pid,&status,WNOHANG,&ru);
        if(waited==pid)break;
        if(waited<0)goto child_error;
        if(stop_signal||(timeout>0&&now()-start>=timeout)){
            timed=1;event(trace,"timeout",NULL);
            kill(-pid,SIGTERM);adopted_children(pid,SIGTERM);
            usleep(200000);kill(-pid,SIGKILL);adopted_children(pid,SIGKILL);
            if(cg_ok)cgroup_kill(cg);
            if(wait4(pid,&status,0,&ru)<0)goto child_error;
            break;
        }
        double sample_time=now();
        if(sample_time-last_sample>TRYACCT_SAMPLE_MS/1000.0*2.5){event(trace,"sample-gap","sampling interval exceeded");r.dropped++;}
        last_sample=sample_time;
        long long rss=0,np=0;
        long long pcpu=proc_metrics(pid,&rss,&np,trace);
        if(np==0)pcpu=-1;
        if(pcpu<0){event(trace,"sample-gap","process snapshot unavailable");r.dropped++;}
        if(pcpu>=0)cpu=pcpu;
        if(np>0&&rss>peakrss)peakrss=rss;
        if(np>0&&np>peakpids)peakpids=np;
        long long cur=cg_ok?cgroup_value(cg,"memory.current",NULL):np>0?rss:-1;
        long long cpeak=cg_ok?cgroup_value(cg,"memory.peak",NULL):peakrss;
        long long ccpu=cg_ok?cgroup_value(cg,"cpu.stat","usage_usec"):cpu;
        long long rd=-1,wr=-1;
        if(cg_ok?cgroup_io(cg,&rd,&wr)==0:proc_io(pid,&rd,&wr)==0){
            if(rd>io_rd)io_rd=rd;
            if(wr>io_wr)io_wr=wr;
        }
        fprintf(trace,"{\"type\":\"sample\",\"timeMs\":%lld,\"cpuUsageNs\":",epoch_ms());
        nullable(trace,ccpu<0?-1:cg_ok?ccpu*1000:ccpu);
        fputs(",\"memoryCurrentBytes\":",trace);nullable(trace,cur);
        fputs(",\"memoryPeakBytes\":",trace);nullable(trace,cpeak);
        fputs(",\"pids\":",trace);nullable(trace,np>0?np:-1);
        fputs(",\"ioReadBytes\":",trace);nullable(trace,rd);
        fputs(",\"ioWriteBytes\":",trace);nullable(trace,wr);
        fputs(",\"source\":",trace);jsonstr(trace,cg_ok?"cgroup-v2":"proc");
        fputs(",\"cpuSource\":",trace);jsonstr(trace,cg_ok?"cgroup-v2":"proc");
        fputs(",\"memorySource\":",trace);jsonstr(trace,cg_ok?"cgroup-v2":"proc");
        fputs(",\"pidsSource\":\"proc\",\"ioSource\":",trace);
        jsonstr(trace,cg_ok?"cgroup-v2":"proc");
        fputs("}\n",trace);fflush(trace);r.samples++;
        usleep(TRYACCT_SAMPLE_MS*1000);
    }
    r.wall=(long long)((now()-start)*1000);
    if(cg_ok){long long v=cgroup_value(cg,"cpu.stat","usage_usec");r.cpu=v<0?-1:v*1000;}
    else r.cpu=(long long)(ru.ru_utime.tv_sec+ru.ru_stime.tv_sec)*1000000000LL+
               (ru.ru_utime.tv_usec+ru.ru_stime.tv_usec)*1000;
    r.peak=cg_ok?cgroup_value(cg,"memory.peak",NULL):peakrss;
    if(!cg_ok&&ru.ru_maxrss>0){
        long long leader_peak=(long long)ru.ru_maxrss*1024;
        if(leader_peak>r.peak)r.peak=leader_peak;
    }
    r.max_pids=peakpids;
    if(cg_ok){
        r.anon=cgroup_value(cg,"memory.stat","anon");
        long long rd,wr;if(cgroup_io(cg,&rd,&wr)==0){io_rd=rd;io_wr=wr;}
        long long final_oom=cgroup_value(cg,"memory.events","oom_kill ");
        if(final_oom>=0&&initial_oom>=0&&final_oom>initial_oom)event(trace,"oom","cgroup memory.events oom_kill increased");
    }
    r.io_read=io_rd;r.io_write=io_wr;
    if(!r.samples){event(trace,"sample-gap","command exited before first sample");r.dropped++;}
    int alive=kill(-pid,0)==0,adopted=adopted_children(pid,0);
    if(alive||adopted){
        r.leftovers=adopted?adopted:1;event(trace,"leftover-reap",NULL);
        kill(-pid,SIGTERM);adopted_children(pid,SIGTERM);
        usleep(100000);kill(-pid,SIGKILL);adopted_children(pid,SIGKILL);
        if(cg_ok)cgroup_kill(cg);
    }
    for(int n=0;n<100;n++){
        pid_t w=waitpid(-1,NULL,WNOHANG);
        if(w>0){if(!r.leftovers)r.leftovers=1;continue;}
        if(w<0&&errno==ECHILD)break;
        adopted_children(pid,SIGKILL);usleep(10000);
    }
    if(cg_ok)rmdir(cg);
    r.exit_code=timed?124:r.leftovers?6:WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);
    strcpy(r.status,timed?"timeout":r.leftovers?"leftovers":r.exit_code?"command-failed":"ok");
    event(trace,"exit",NULL);
    if(fclose(trace)||save_result(&r))return 4;
    return r.exit_code;
child_error:
    kill(-pid,SIGKILL);adopted_children(pid,SIGKILL);waitpid(pid,NULL,0);
infra:
    if(cg_ok){cgroup_kill(cg);rmdir(cg);}
    write_header(trace,&r,host,&header_written);
    event(trace,"error","runner infrastructure failure");fclose(trace);save_result(&r);return 4;
}
static char *load(const char *p){FILE *f=fopen(p,"r");if(!f)return NULL;fseek(f,0,SEEK_END);long n=ftell(f);rewind(f);if(n<0||n>1000000){fclose(f);return NULL;}char *b=calloc((size_t)n+1,1);if(!b){fclose(f);return NULL;}if(fread(b,1,(size_t)n,f)!=(size_t)n){free(b);fclose(f);return NULL;}fclose(f);return b;}
static char *field(const char *json,const char *key,char *out,size_t n){char pattern[128];snprintf(pattern,sizeof pattern,"\"%s\":",key);const char *p=strstr(json,pattern);if(!p)return NULL;p+=strlen(pattern);while(isspace((unsigned char)*p))p++;if(*p=='"'){p++;size_t k=0;while(*p&&*p!='"'&&k<n-1)out[k++]=*p++;out[k]=0;}else{size_t k=0;while(*p&&*p!=','&&*p!='}'&&k<n-1)out[k++]=*p++;out[k]=0;}return out;}
static void show(const char *j,const char *k){char b[256];printf("%s: %s\n",k,field(j,k,b,sizeof b)?strcmp(b,"null")?b:"unknown":"unknown");}
static int report(int argc,char **argv){if(argc!=3)return 2;char *j=load(argv[2]);if(!j)return 4;const char *keys[]={"attemptId","backend","status","measurementMethod","enforcement","exitCode","wallTimeMs","cpuTimeNs","peakMemoryBytes","anonMemoryBytes","ioReadBytes","ioWriteBytes","peakPids","leftoverCount","sampleCount","droppedSamples"};for(size_t k=0;k<sizeof keys/sizeof *keys;k++)show(j,keys[k]);free(j);return 0;}
static int compare(int argc,char **argv){if(argc!=4)return 2;char *a=load(argv[2]),*b=load(argv[3]);if(!a||!b){free(a);free(b);return 4;}char x[256],y[256];const char *same[]={"measurementMethod","backend"};for(int i=0;i<2;i++)if(!field(a,same[i],x,sizeof x)||!field(b,same[i],y,sizeof y)||strcmp(x,y)){fprintf(stderr,"cannot compare: different %s\n",same[i]);free(a);free(b);return 2;}field(a,"status",x,sizeof x);field(b,"status",y,sizeof y);if(!strcmp(x,"admission-refused")||!strcmp(y,"admission-refused")){fputs("cannot compare admission refusals\n",stderr);free(a);free(b);return 2;}const char *keys[]={"wallTimeMs","cpuTimeNs","peakMemoryBytes"};for(int i=0;i<3;i++){field(a,keys[i],x,sizeof x);field(b,keys[i],y,sizeof y);if(!strcmp(x,"null")||!strcmp(y,"null"))printf("%s: unknown\n",keys[i]);else printf("%s delta: %lld\n",keys[i],atoll(y)-atoll(x));}puts("Single-run deltas are descriptive, not statistical evidence.");free(a);free(b);return 0;}
static int serve(int argc,char **argv){const char *bind="127.0.0.1",*port="8787";for(int i=2;i<argc;i++){if(i+1>=argc)return 2;if(!strcmp(argv[i],"--bind"))bind=argv[++i];else if(!strcmp(argv[i],"--port"))port=argv[++i];else return 2;}if(strcmp(bind,"127.0.0.1")&&strcmp(bind,"localhost")&&!getenv("TRYACCT_ACCESS_TOKEN")){fputs("non-loopback bind requires TRYACCT_ACCESS_TOKEN\n",stderr);return 2;}setenv("TRYACCT_BIND",bind,1);setenv("TRYACCT_PORT",port,1);execlp("node","node","dashboard/dist/server.js",NULL);perror("serve: build dashboard first");return 4;}
static void help(void){puts("TryAcct " TRYACCT_VERSION "\nusage: tryacct probe | fork SOURCE --name NAME | run [options] -- COMMAND [ARGS] | report LEDGER | compare BEFORE AFTER | drop NAME | serve [--bind HOST] [--port PORT]\nrun options: --backend process|microvm --workspace NAME --memory BYTES --cpus N --pids N --timeout SECONDS --trace PATH --require-cgroup");}
int main(int argc,char **argv){signal(SIGINT,on_signal);signal(SIGTERM,on_signal);if(argc<2||!strcmp(argv[1],"--help")){help();return 0;}if(!strcmp(argv[1],"--version")){puts(TRYACCT_VERSION);return 0;}if(!strcmp(argv[1],"probe"))return probe();if(!strcmp(argv[1],"fork"))return cmd_fork(argc,argv);if(!strcmp(argv[1],"drop"))return cmd_drop(argc,argv);if(!strcmp(argv[1],"run"))return run(argc,argv);if(!strcmp(argv[1],"report"))return report(argc,argv);if(!strcmp(argv[1],"compare"))return compare(argc,argv);if(!strcmp(argv[1],"serve"))return serve(argc,argv);help();return 2;}
