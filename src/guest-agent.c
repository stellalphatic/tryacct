#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/reboot.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mount.h>
#include <sys/reboot.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

/* PID 1 in a dedicated guest image. The command disk is /dev/vdb. */
int main(void){
    mkdir("/dev",0755);mkdir("/proc",0555);mkdir("/workspace",0755);
    mount("devtmpfs","/dev","devtmpfs",0,NULL);
    mount("proc","/proc","proc",0,NULL);
    int mounted=0;
    for(int i=0;i<100;i++){
        if(mount("/dev/vdb","/workspace","ext4",0,NULL)==0){mounted=1;break;}
        usleep(100000);
    }
    if(!mounted){dprintf(2,"tryacct-agent: workspace disk unavailable: %s\n",strerror(errno));return 4;}
    int fd=open("/workspace/.tryacct-command",O_RDONLY|O_CLOEXEC);
    if(fd<0){dprintf(2,"tryacct-agent: command missing\n");return 4;}
    char buf[65536];ssize_t n=read(fd,buf,sizeof buf);close(fd);
    if(n<=0||n==(ssize_t)sizeof buf||buf[n-1]!=0)return 4;
    char *argv[1024];size_t argc=0;
    for(ssize_t i=0;i<n;){
        if(argc>=1023||buf[i]==0)return 4;
        argv[argc++]=buf+i;
        while(i<n&&buf[i])i++;
        i++;
    }
    argv[argc]=NULL;
    if(chdir("/workspace"))return 4;
    pid_t pid=fork();
    if(pid==0){execvp(argv[0],argv);_exit(127);}
    if(pid<0)return 4;
    int status=0;struct rusage ru={0};
    if(wait4(pid,&status,0,&ru)<0)return 4;
    int code=WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);
    long long cpu=((long long)ru.ru_utime.tv_sec+ru.ru_stime.tv_sec)*1000000000LL+
                  ((long long)ru.ru_utime.tv_usec+ru.ru_stime.tv_usec)*1000;
    long long peak=(long long)ru.ru_maxrss*1024;
    fd=open("/workspace/.tryacct-result",O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600);
    if(fd<0)return 4;
    dprintf(fd,"%d %lld %lld\n",code,cpu,peak);
    fsync(fd);close(fd);sync();
    reboot(LINUX_REBOOT_CMD_RESTART);
    return 4;
}
