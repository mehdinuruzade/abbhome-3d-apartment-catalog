# Projects

One folder per developer, one folder per project inside it:

```
projects/<developer>/<project>/project.json   name, address, ABB project id, building ids
projects/<developer>/<project>/inputs/        plans and drawings from the developer
package/<developer>/<project>/                the ready package for the engineers (made by the tool)
package/shared/kit-1/                         files every project uses, uploaded once
```

| Developer | Project | Folder |
|---|---|---|
| Avant | Green (Green by Avant) | `projects/avant/green/` |

Make the package: `python3 tools/package_project.py projects/avant/green`
