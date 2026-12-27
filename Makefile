CC ?= cc
CFLAGS ?= -O2 -g -std=c11 -Wall -Wextra -Werror
CPPFLAGS += -Iinclude

all: tryacct

tryacct: src/tryacct.c include/tryacct.h
	$(CC) $(CPPFLAGS) $(CFLAGS) src/tryacct.c -o $@

test: tryacct
	python3 tests/test_runner.py

clean:
	rm -f tryacct

.PHONY: all test clean
