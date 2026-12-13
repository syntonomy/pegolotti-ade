export const connectorWorkflowsTable = 'pegolottiConnectorWorkflows'
export const connectorWorkflowSchema = `
  CREATE TABLE IF NOT EXISTS ${connectorWorkflowsTable} (
    taskId TEXT NOT NULL, origin TEXT NOT NULL, revision INTEGER NOT NULL,
    record TEXT NOT NULL, PRIMARY KEY (taskId, origin)
  );
`
