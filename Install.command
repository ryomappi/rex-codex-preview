#!/bin/zsh -l
cd -- "${0:A:h}" || exit 1
/bin/bash ./install.sh
result=$?
read -r '?Press Return to close.'
exit "$result"
