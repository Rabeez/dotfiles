package main

import (
	"os"

	"dotbackup/internal/cli"
)

func main() { os.Exit(cli.Execute()) }
