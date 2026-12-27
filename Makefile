CC ?= cc
CFLAGS ?= -O2 -g -std=c11 -Wall -Wextra -Werror
CPPFLAGS += -Iinclude

all: tryacct

guest-agent: src/guest-agent.c
	$(CC) -static -O2 -std=c11 -Wall -Wextra -Werror src/guest-agent.c -o $@

tryacct: src/tryacct.c include/tryacct.h
	$(CC) $(CPPFLAGS) $(CFLAGS) src/tryacct.c -o $@

test: tryacct
	python3 tests/test_runner.py

clean:
	rm -f tryacct guest-agent

.PHONY: all test clean
