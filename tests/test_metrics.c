#define main tryacct_program_main
#include "../src/tryacct.c"
#undef main

int main(int argc,char **argv){
    if(argc!=2)return 2;
    long long rd=-1,wr=-1;
    if(cgroup_io(argv[1],&rd,&wr))return 3;
    printf("%lld %lld %lld\n",rd,wr,cgroup_value(argv[1],"memory.events","oom_kill "));
    return 0;
}
