# 活字格宿主

先只读确认工程全路径、未保存状态和原有权限。原生页面、母版、命令、数据和权限由活字格管理。用 `api.app.getProjectSaveStatus` 核实唯一目标。修改前确认范围，保存后回读，运行时另验。按需读取[设计器基线](../using-forguncy-react/references/designer-target-and-baseline.md)和[权限与交付](../using-forguncy-react/references/permissions-and-delivery.md)。

新建、修改列表、统计、详情或写入命令时，按[查询性能](references/query-performance.md)检查查询范围、分页、执行计划、权限和写入代价。出现重复请求和跨区刷新时先核对[区域请求](../using-forguncy-react/references/region-requests.md)。
