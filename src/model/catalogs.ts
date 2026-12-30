// Each query returns the same ordered column or foreign-key tuple as database.ts.
export const sqlServer = {
  databases: 'SELECT name FROM sys.databases WHERE state=0 AND HAS_DBACCESS(name)=1 ORDER BY name',
  current: 'SELECT DB_NAME()',
  columns: `SELECT s.name,t.name,c.name,y.name,CASE WHEN c.is_nullable=0 THEN 1 ELSE 0 END,
      d.definition,k.key_ordinal
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
    JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types y ON y.user_type_id=c.user_type_id
    LEFT JOIN sys.default_constraints d ON d.object_id=c.default_object_id
    LEFT JOIN sys.indexes i ON i.object_id=t.object_id AND i.is_primary_key=1
    LEFT JOIN sys.index_columns k ON k.object_id=i.object_id AND k.index_id=i.index_id AND k.column_id=c.column_id
    WHERE t.is_ms_shipped=0 ORDER BY s.name,t.name,c.column_id`,
  keys: `SELECT SCHEMA_NAME(t.schema_id),t.name,f.name,a.name,SCHEMA_NAME(p.schema_id),p.name,b.name
    FROM sys.foreign_keys f JOIN sys.foreign_key_columns k ON k.constraint_object_id=f.object_id
    JOIN sys.tables t ON t.object_id=k.parent_object_id JOIN sys.tables p ON p.object_id=k.referenced_object_id
    JOIN sys.columns a ON a.object_id=t.object_id AND a.column_id=k.parent_column_id
    JOIN sys.columns b ON b.object_id=p.object_id AND b.column_id=k.referenced_column_id
    ORDER BY f.object_id,k.constraint_column_id`,
}

export const oracle = {
  databases: 'SELECT DISTINCT owner FROM all_tables ORDER BY owner',
  current: '',
  columns: `SELECT c.owner,c.table_name,c.column_name,c.data_type,CASE WHEN c.nullable='N' THEN 1 ELSE 0 END,
      c.data_default,k.position
    FROM all_tab_columns c JOIN all_tables t ON t.owner=c.owner AND t.table_name=c.table_name
    LEFT JOIN (SELECT a.owner,a.table_name,a.column_name,a.position FROM all_cons_columns a
      JOIN all_constraints p ON p.owner=a.owner AND p.constraint_name=a.constraint_name
      WHERE p.constraint_type='P') k ON k.owner=c.owner AND k.table_name=c.table_name AND k.column_name=c.column_name
    WHERE c.owner=:owner ORDER BY c.table_name,c.column_id`,
  keys: `SELECT f.owner,f.table_name,f.constraint_name,a.column_name,f.r_owner,b.table_name,b.column_name
    FROM all_constraints f JOIN all_cons_columns a ON a.owner=f.owner AND a.constraint_name=f.constraint_name
    LEFT JOIN all_cons_columns b ON b.owner=f.r_owner AND b.constraint_name=f.r_constraint_name AND b.position=a.position
    WHERE f.owner=:owner AND f.constraint_type='R' ORDER BY f.table_name,f.constraint_name,a.position`,
}

export const db2 = {
  databases: 'SELECT CURRENT SERVER FROM SYSIBM.SYSDUMMY1',
  current: '',
  columns: `SELECT c.tabschema,c.tabname,c.colname,c.typename,CASE WHEN c.nulls='N' THEN 1 ELSE 0 END,
      c.default,c.keyseq FROM syscat.columns c JOIN syscat.tables t
    ON t.tabschema=c.tabschema AND t.tabname=c.tabname
    WHERE t.type='T' AND t.tabschema NOT LIKE 'SYS%' ORDER BY c.tabschema,c.tabname,c.colno`,
  keys: `SELECT f.tabschema,f.tabname,f.constname,a.colname,f.reftabschema,f.reftabname,b.colname
    FROM syscat.references f JOIN syscat.keycoluse a
      ON a.tabschema=f.tabschema AND a.tabname=f.tabname AND a.constname=f.constname
    JOIN syscat.keycoluse b ON b.tabschema=f.reftabschema AND b.tabname=f.reftabname
      AND b.constname=f.refkeyname AND b.colseq=a.colseq
    WHERE f.tabschema NOT LIKE 'SYS%' ORDER BY f.tabschema,f.tabname,f.constname,a.colseq`,
}

export const duckdb = {
  databases: 'SELECT current_database()',
  current: '',
  columns: `SELECT c.schema_name,c.table_name,c.column_name,c.data_type,NOT c.is_nullable,c.column_default,
      list_position(k.constraint_column_names,c.column_name)
    FROM duckdb_columns() c JOIN duckdb_tables() t ON c.database_oid=t.database_oid AND c.table_oid=t.table_oid
    LEFT JOIN duckdb_constraints() k ON k.database_oid=t.database_oid AND k.table_oid=t.table_oid
      AND k.constraint_type='PRIMARY KEY'
    WHERE c.database_name=current_database() AND NOT t.internal ORDER BY c.schema_name,c.table_name,c.column_index`,
  keys: `SELECT schema_name,table_name,constraint_name,unnest(constraint_column_names),schema_name AS parent_schema,
      referenced_table,unnest(referenced_column_names),generate_subscripts(constraint_column_names,1) AS seq
    FROM duckdb_constraints() WHERE database_name=current_database() AND constraint_type='FOREIGN KEY'
    ORDER BY schema_name,table_name,constraint_name,seq`,
}

export const h2 = {
  databases: 'SELECT DATABASE()',
  current: '',
  columns: `SELECT c.table_schema,c.table_name,c.column_name,c.data_type,CASE WHEN c.is_nullable='NO' THEN 1 ELSE 0 END,
      c.column_default,k.ordinal_position FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
    LEFT JOIN (SELECT a.* FROM information_schema.key_column_usage a JOIN information_schema.table_constraints p
      ON p.constraint_schema=a.constraint_schema AND p.constraint_name=a.constraint_name WHERE p.constraint_type='PRIMARY KEY') k
      ON k.table_schema=c.table_schema AND k.table_name=c.table_name AND k.column_name=c.column_name
    WHERE t.table_type='BASE TABLE' AND t.table_schema<>'INFORMATION_SCHEMA'
    ORDER BY c.table_schema,c.table_name,c.ordinal_position`,
  keys: `SELECT a.table_schema,a.table_name,a.constraint_name,a.column_name,b.table_schema,b.table_name,b.column_name
    FROM information_schema.referential_constraints f JOIN information_schema.key_column_usage a
      ON a.constraint_schema=f.constraint_schema AND a.constraint_name=f.constraint_name
    JOIN information_schema.key_column_usage b ON b.constraint_schema=f.unique_constraint_schema
      AND b.constraint_name=f.unique_constraint_name AND b.ordinal_position=a.position_in_unique_constraint
    ORDER BY a.table_schema,a.table_name,a.constraint_name,a.ordinal_position`,
}

export const clickhouse = {
  databases: 'SELECT name FROM system.databases ORDER BY name',
  current: 'SELECT currentDatabase()',
  columns: `SELECT '',table,name,type,NOT startsWith(type,'Nullable('),default_expression,0,
      is_in_sorting_key,is_in_primary_key FROM system.columns
    WHERE database=currentDatabase() AND table IN (SELECT name FROM system.tables
      WHERE database=currentDatabase() AND engine NOT IN ('View','MaterializedView','LiveView','WindowView'))
    ORDER BY table,position`,
  keys: '',
}
