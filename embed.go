package main

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed all:frontend/dist
var embeddedFrontend embed.FS

func getFrontendFS() http.FileSystem {
	sub, err := fs.Sub(embeddedFrontend, "frontend/dist")
	if err != nil {
		return nil
	}
	return http.FS(sub)
}
