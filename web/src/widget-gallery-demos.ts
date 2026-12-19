/**
 * The widget gallery's demo content: the component groups, their names, and
 * the sample payload each CLIO component is shown with. Kept apart from the
 * gallery's interface so the sample data can grow without touching it.
 */
import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';
import galleryLoadProfile from '@/lib/gallery-load-profile.json';
import { scenarioDemo } from './widget-gallery-scenarios';
import { chartRows, heatmapRows, trajectoryRows, spectrumRows } from './widget-gallery-sample-rows';

export type ComponentName = string;
export type DemoComponent = Record<string, unknown> & { id: string; component: string };

export const basicExamples: Record<string, string> = {
  Column: '00_complex-layout',
  Divider: '01_flight-status',
  List: '34_child-list-template',
  Modal: '36_modal',
  Row: '00_row-layout',
  Text: '00_formatted-text',
};

export const groups: Array<{ title: string; names: string[] }> = [
  {
    title: t`Data and space`,
    names: [
      'clio.chart.v1',
      'clio.data-table.v1',
      'clio.map.v1',
      'clio.raster-viewport.v1',
      'clio.layered-map.v1',
      'clio.section.v1',
      'clio.profile-stack.v1',
      'clio.mesh-viewport.v1',
    ],
  },
  {
    title: t`Decisions and work`,
    names: [
      'clio.weather.v1',
      'clio.message-draft.v1',
      'clio.steps.v1',
      'clio.connect-card.v1',
      'clio.action-card.v1',
      'clio.approval.v1',
      'clio.workflow.v1',
    ],
  },
  {
    title: t`Information`,
    names: [
      'clio.metric.v1',
      'clio.status.v1',
      'clio.progress.v1',
      'clio.callout.v1',
      'clio.artifact.v1',
      'clio.code.v1',
      'clio.diff.v1',
      'clio.compare.v1',
      'clio.mermaid.v1',
    ],
  },
  {
    title: t`Controls`,
    names: [
      'Button',
      'CheckBox',
      'ChoicePicker',
      'DateTimeInput',
      'Slider',
      'TextField',
      'clio.slider.v1',
    ],
  },
  {
    title: t`Layout and media`,
    names: [
      'Carousel',
      'Column',
      'Divider',
      'Frame',
      'Grid',
      'Icon',
      'Image',
      'List',
      'Modal',
      'Row',
      'Tabs',
      'Text',
      'Video',
    ],
  },
];

export const labels: Record<string, string> = {
  'clio.chart.v1': t`Chart`,
  'clio.data-table.v1': t`Data table`,
  'clio.map.v1': t`Map`,
  'clio.raster-viewport.v1': t`Raster viewport`,
  'clio.layered-map.v1': t`Layered map`,
  'clio.section.v1': t`Section`,
  'clio.profile-stack.v1': t`Profile stack`,
  'clio.mesh-viewport.v1': t`3D viewport`,
  'clio.message-draft.v1': t`Message draft`,
  'clio.action-card.v1': t`Action card`,
  'clio.approval.v1': t`Approval`,
  'clio.workflow.v1': t`Workflow`,
  'clio.callout.v1': t`Callout`,
  'clio.artifact.v1': t`Artifact`,
  'clio.mermaid.v1': t`Diagram`,
  'clio.slider.v1': t`Numeric slider`,
  'clio.weather.v1': t`Weather`,
  'clio.steps.v1': t`Steps`,
  'clio.connect-card.v1': t`Connectors`,
  'clio.compare.v1': t`Before / after compare`,
  'clio.metric.v1': t`Metric`,
  'clio.status.v1': t`Status`,
  'clio.progress.v1': t`Progress`,
  'clio.code.v1': t`Code`,
  'clio.diff.v1': t`Diff`,
};

export function clioDemo(name: ComponentName, variant: string): DemoComponent[] {
  const { agent } = vocab;
  const root = (component: DemoComponent): DemoComponent[] => [
    { id: 'root', component: 'Column', children: ['demo'] },
    component,
  ];
  const action = (event: string) => ({ event: { name: event } });
  const scenario = scenarioDemo(name);
  if (scenario) return scenario;
  switch (name) {
    case 'Button':
      return [
        { id: 'root', component: 'Column', children: ['button'] },
        {
          id: 'button',
          component: name,
          child: 'label',
          variant: 'primary',
          action: action('gallery.button-clicked'),
        },
        { id: 'label', component: 'Text', text: t`Run analysis` },
      ];
    case 'CheckBox':
      return root({
        id: 'demo',
        component: name,
        label: t`Include quality-flagged stations`,
        value: { path: '/demo/checked' },
      });
    case 'ChoicePicker': {
      const searchable = variant === 'single-search' || variant === 'multi-search';
      return root({
        id: 'demo',
        component: name,
        label: searchable ? t`Plant ID` : t`Compare by`,
        options: searchable
          ? Array.from({ length: 150 }, (_, index) => ({
              label: t`Plant ${index + 1}`,
              value: String(index + 1),
            }))
          : [
              { label: t`Region`, value: 'region' },
              { label: t`Station type`, value: 'type' },
              { label: t`Quality`, value: 'quality' },
            ],
        value: { path: '/demo/choice' },
        variant: variant === 'multi-search' ? 'multipleSelection' : 'mutuallyExclusive',
        displayStyle: 'chips',
      });
    }
    case 'DateTimeInput':
      return root({
        id: 'demo',
        component: name,
        label: t`Observation cutoff`,
        value: { path: '/demo/cutoff' },
        enableDate: true,
        enableTime: true,
      });
    case 'Slider':
      return root({
        id: 'demo',
        component: name,
        label: t`Minimum magnitude`,
        min: 0,
        max: 10,
        value: { path: '/demo/magnitude' },
      });
    case 'TextField':
      return root({
        id: 'demo',
        component: name,
        label: t`Station note`,
        value: { path: '/demo/note' },
        variant: 'longText',
      });
    case 'Icon':
      return root({ id: 'demo', component: name, name: 'calendarToday' });
    case 'Image':
      return root({
        id: 'demo',
        component: name,
        url: 'artifact://artifact_plot',
        description: t`Vertical displacement chart`,
        variant: 'mediumFeature',
      });
    case 'Video':
      return root({
        id: 'demo',
        component: name,
        url: 'artifact://artifact_guide_export',
        accessibility: { label: t`Export and open a saved conversation` },
      });
    case 'Carousel':
      return [
        {
          id: 'root',
          component: 'Carousel',
          children: ['find', 'mark', 'watch'],
          accessibility: { label: t`Find and keep useful messages` },
        },
        { id: 'find', component: 'Column', children: ['find-image', 'find-caption'] },
        {
          id: 'find-image',
          component: 'Image',
          url: 'artifact://artifact_guide_find',
          description: t`Message rail preview`,
          fit: 'contain',
          variant: 'largeFeature',
        },
        {
          id: 'find-caption',
          component: 'Text',
          text: t`Point to a message in the rail to see its title and context, then open it.`,
        },
        { id: 'mark', component: 'Column', children: ['mark-image', 'mark-caption'] },
        {
          id: 'mark-image',
          component: 'Image',
          url: 'artifact://artifact_guide_mark',
          description: t`Marked messages list`,
          fit: 'contain',
          variant: 'largeFeature',
        },
        {
          id: 'mark-caption',
          component: 'Text',
          text: t`Mark a useful message. Open Marked messages to return to it later.`,
        },
        { id: 'watch', component: 'Column', children: ['export-video', 'export-caption'] },
        {
          id: 'export-video',
          component: 'Video',
          url: 'artifact://artifact_guide_export',
          accessibility: { label: t`Export and open a saved conversation` },
        },
        {
          id: 'export-caption',
          component: 'Text',
          text: t`Export the conversation when you need a saved review to share.`,
        },
      ];
    case 'Tabs':
      return [
        {
          id: 'root',
          component: 'Tabs',
          tabs: [
            { title: t`Summary`, child: 'summary' },
            { title: t`Observations`, child: 'observations' },
            { title: t`Next steps`, child: 'next-steps' },
          ],
        },
        {
          id: 'summary',
          component: 'Text',
          text: t`Three field sites were reviewed this morning.`,
        },
        {
          id: 'observations',
          component: 'Text',
          text: t`Berkeley: clear signal. Fresno: incomplete record. Reno: follow-up needed.`,
        },
        {
          id: 'next-steps',
          component: 'Text',
          text: t`Check the Fresno record and schedule a Reno visit.`,
        },
      ];
    case 'Frame':
      return [
        {
          id: 'root',
          component: name,
          title: t`Station summary`,
          description: t`Three recent observations`,
          child: 'demo',
        },
        { id: 'demo', component: 'Text', text: t`Berkeley moved 2 mm this week.` },
      ];
    case 'Grid':
      return [
        { id: 'root', component: name, columns: 3, children: ['one', 'two', 'three'] },
        ...['Berkeley', 'Fresno', 'Reno'].map((text, index) => ({
          id: ['one', 'two', 'three'][index]!,
          component: 'Text',
          text,
        })),
      ];
    case 'clio.chart.v1': {
      const examples: Record<
        string,
        {
          title: string;
          data?: Record<string, unknown>[];
          dataUri?: string;
          xField: string;
          xType?: string;
          yField: string;
          colorField: string;
          entityField: string;
        }
      > = {
        scatter: {
          title: t`Earthquake depth and magnitude`,
          data: chartRows,
          xField: 'depth',
          yField: 'magnitude',
          colorField: 'region',
          entityField: 'id',
        },
        boxplot: {
          title: t`Magnitude by region`,
          data: chartRows,
          xField: 'region',
          yField: 'magnitude',
          colorField: 'region',
          entityField: 'id',
        },
        heatmap: {
          title: t`Events by region and day`,
          data: heatmapRows,
          xField: 'day',
          yField: 'region',
          colorField: 'events',
          entityField: 'id',
        },
        trajectories: {
          title: t`Displacement over time`,
          data: trajectoryRows,
          xField: 'day',
          yField: 'displacement',
          colorField: 'region',
          entityField: 'id',
        },
        'storm-series': {
          title: t`Storm wind speed over time`,
          dataUri: 'artifact://artifact_gallery_storm_tracks',
          xField: 'time',
          xType: 'temporal',
          yField: 'wind_kt',
          colorField: 'storm',
          entityField: 'storm',
        },
        spectra: {
          title: t`Sample spectra`,
          data: spectrumRows,
          xField: 'wavelength',
          yField: 'intensity',
          colorField: 'sample',
          entityField: 'id',
        },
        'intro-load': {
          title: t`Relative load by specimen height`,
          data: galleryLoadProfile,
          xField: 'height',
          yField: 'relative_load',
          colorField: 'zone',
          entityField: 'id',
        },
      };
      return root({
        id: 'demo',
        component: name,
        preset:
          variant === 'storm-series'
            ? 'trajectories'
            : variant === 'intro-load'
              ? 'scatter'
              : variant,
        height: 380,
        ...examples[variant],
      });
    }
    case 'clio.data-table.v1':
      return root({
        id: 'demo',
        component: name,
        columns: ['id', 'region', 'depth', 'magnitude'],
        rows: chartRows,
      });
    case 'clio.map.v1':
      return variant === 'storm-tracks'
        ? root({
            id: 'demo',
            component: name,
            title: t`Synthetic Atlantic storm tracks`,
            dataUri: 'artifact://artifact_gallery_storm_tracks',
            latitudeField: 'lat',
            longitudeField: 'lon',
            labelField: 'label',
            idField: 'observation_id',
            trackField: 'storm',
            orderField: 'time',
            filterFields: ['storm', 'time', 'wind_kt'],
          })
        : root({
            id: 'demo',
            component: name,
            title: t`Field sites`,
            selection: { path: '/selection/sites' },
            selectionField: 'id',
            points: [
              {
                id: 'berkeley',
                label: t`Berkeley`,
                latitude: 37.8715,
                longitude: -122.273,
                category: t`Field site`,
                detail: t`Northern California`,
              },
              {
                id: 'fresno',
                label: t`Fresno`,
                latitude: 36.7378,
                longitude: -119.7871,
                category: t`Lab`,
                detail: t`Central Valley`,
              },
              {
                id: 'reno',
                label: t`Reno`,
                latitude: 39.5296,
                longitude: -119.8138,
                category: t`Field site`,
                detail: t`Nevada`,
              },
            ],
          });
    case 'clio.mesh-viewport.v1':
      return variant === 'intro-load'
        ? root({
            id: 'demo',
            component: name,
            title: t`Illustrative load field`,
            meshUri: 'artifact://artifact_gallery_load_specimen_glb',
            format: 'glb',
            field: 'relative_load',
          })
        : root({
            id: 'demo',
            component: name,
            title: t`Surface mesh sample`,
            meshUri: 'artifact://artifact_gallery_terrain_glb',
            format: 'glb',
          });
    case 'clio.raster-viewport.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Temperature field`,
        rasterUri: 'artifact://artifact_raster_demo',
        colormap: 'viridis',
        unit: '°C',
        overlay: { variable: 'classes', opacity: 0.6 },
      });
    case 'clio.layered-map.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Warm events over a month`,
        layers: [
          {
            id: 'anomaly',
            kind: 'grid',
            label: t`Temperature anomaly`,
            gridUri: 'artifact://artifact_gallery_sst_anomaly',
            variable: 'sst_anomaly',
            colormap: 'balance',
            valueRange: [-3, 3],
            unit: '°C',
          },
          {
            id: 'events',
            kind: 'tracks',
            label: t`Event centres`,
            dataUri: 'artifact://artifact_gallery_event_tracks',
            latitudeField: 'lat',
            longitudeField: 'lon',
            idField: 'event',
            trackField: 'event',
            timeField: 'time',
            categoryField: 'event',
          },
          {
            id: 'stations',
            kind: 'points',
            label: t`Planned stations`,
            dataUri: 'artifact://artifact_gallery_stations',
            latitudeField: 'lat',
            longitudeField: 'lon',
            idField: 'name',
            labelField: 'name',
            editable: true,
          },
        ],
        camera: { longitude: 15, latitude: 37, zoom: 3.2 },
        time: { path: '/selection/time' },
        timeField: 'time',
        selection: { path: '/selection/event' },
        selectionField: 'event',
        draw: { mode: 'path', value: { path: '/view/path' } },
        edits: { path: '/view/stations' },
      });
    case 'clio.section.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Meridional section`,
        sectionUri: 'artifact://artifact_gallery_section',
        variables: ['CT', 'SA'],
        colormap: 'viridis',
        contourInterval: 2,
        selection: { path: '/selection/profile' },
        selectionField: 'profile',
        pointer: { path: '/view/point' },
      });
    case 'clio.profile-stack.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`600 profiles against a model`,
        dataUri: 'artifact://artifact_gallery_profiles',
        profileField: 'profile',
        verticalField: 'pressure',
        valueField: 'CT',
        variables: ['CT', 'SA'],
        overlayField: 'model_CT',
        categoryField: 'region',
        unit: '°C',
        verticalUnit: 'dbar',
        selection: { path: '/selection/profile' },
        selectionField: 'profile',
        excluded: { path: '/view/excluded' },
      });
    case 'clio.weather.v1':
      return root({
        id: 'demo',
        component: name,
        location: t`Berkeley, California`,
        timeZone: 'America/Los_Angeles',
        observedAt: '2026-10-01T13:35:00-07:00',
        // i18n-ignore: sample agent output; the weather view reads English conditions
        condition: 'Partly cloudy',
        temperature: 67,
        temperatureUnit: 'F',
        source: t`Example forecast`,
        windSpeed: 9,
        windUnit: 'mph',
        hourly: Array.from({ length: 24 }, (_, index) => ({
          time: new Date(Date.parse('2026-10-01T14:00:00-07:00') + index * 3_600_000).toISOString(),
          condition: ['Sunny', 'Cloudy', 'Rain'][Math.floor(index / 4) % 3],
          temperature: 68 + Math.round(5 * Math.sin(index / 3)),
          precipitationChance: [5, 15, 60][Math.floor(index / 4) % 3],
        })),
        daily: Array.from({ length: 10 }, (_, index) => ({
          date: new Date(Date.parse('2026-10-01T12:00:00Z') + index * 86_400_000)
            .toISOString()
            .slice(0, 10),
          condition: ['Sunny', 'Cloudy', 'Rain'][index % 3],
          high: 76 - index,
          low: 53 - index,
          precipitationChance: [10, 20, 75][index % 3],
        })),
      });
    case 'clio.message-draft.v1':
      return root({
        id: 'demo',
        component: name,
        kind: 'email',
        title: t`Update a collaborator`,
        versions: [
          {
            label: t`Direct`,
            to: ['collaborator@example.org'],
            subject: t`Field data review`,
            body: t`Hi Morgan,

The review needs two more days. I will send the checked results Friday.

Thanks,
Alex`,
          },
          {
            label: t`Warm`,
            to: ['collaborator@example.org'],
            subject: t`An update on the field data`,
            body: t`Hi Morgan,

I am checking a few more records before sharing the results. Thank you for your patience.

Alex`,
          },
        ],
      });
    case 'clio.compare.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Homepage layout update`,
        caption: t`Drag the divider or use arrow keys to inspect before and after.`,
        before: 'artifact://artifact_compare_before',
        after: 'artifact://artifact_compare_after',
        beforeLabel: t`Before`,
        afterLabel: t`After`,
        initialPosition: 50,
      });
    case 'clio.connect-card.v1':
      return root({
        id: 'demo',
        component: name,
        items: [
          {
            id: 'google_drive',
            kind: 'source',
            // i18n-ignore: product brand name
            name: 'Google Drive',
            description: t`Access and read files and folders from Google Drive`,
            connected: false,
          },
          {
            id: 'github',
            kind: 'source',
            name: 'GitHub',
            connected: true,
          },
          {
            id: 'globus',
            kind: 'source',
            name: 'Globus',
            description: t`Browse collections and transfer research data through Globus`,
            connected: false,
          },
        ],
      });
    case 'clio.steps.v1':
      return [
        {
          id: 'root',
          component: 'Column',
          children: ['cad_guide', 'click_guide'],
        },
        {
          id: 'cad_guide',
          component: name,
          title: t`Assemble the L-bracket`,
          progress: JSON.stringify({ completed: ['base'], deadlines: {} }),
          steps: [
            {
              id: 'base',
              title: t`Place the base plate`,
              actor: 'agent',
              detail: t`${ph({ agent: vocab.agent })} generates the 60 × 40 × 6 mm base plate aligned on the XY plane.`,
              visual: {
                kind: 'model',
                meshUri: 'artifact://artifact_bracket_assembly',
                format: 'glb',
                highlight: ['base_plate'],
                assemble: true,
              },
            },
            {
              id: 'flange',
              title: t`Attach the vertical flange`,
              actor: 'person',
              detail: t`Align the 40 mm upright wall flush with the rear edge of the base plate.`,
              visual: {
                kind: 'model',
                meshUri: 'artifact://artifact_bracket_assembly',
                format: 'glb',
                highlight: ['vertical_flange'],
                assemble: true,
              },
            },
            {
              id: 'gussets',
              title: t`Seat the reinforcement gussets`,
              actor: 'person',
              detail: t`Slide both triangular gusset ribs into the inner corner to stiffen the joint.`,
              visual: {
                kind: 'model',
                meshUri: 'artifact://artifact_bracket_assembly',
                format: 'glb',
                highlight: ['gusset_rib'],
                assemble: true,
              },
            },
            {
              id: 'bolts',
              title: t`Fasten the four mounting bolts`,
              actor: 'person',
              detail: t`Seat the M6 hex heads on the base and upright faces and torque evenly.`,
              visual: {
                kind: 'model',
                meshUri: 'artifact://artifact_bracket_assembly',
                format: 'glb',
                highlight: ['mounting_bolts'],
                assemble: true,
              },
            },
          ],
        },
        {
          id: 'click_guide',
          component: name,
          title: t`Connect a source in Settings`,
          steps: [
            {
              id: 'open_sources',
              title: t`Open the Sources tab`,
              actor: 'person',
              detail: t`Select Sources in the Settings sidebar to see available cloud storage providers.`,
              visual: {
                kind: 'image',
                uri: 'artifact://artifact_settings_step_1',
                marks: [{ shape: 'point', x: 0.12, y: 0.37, label: t`Click Sources` }],
              },
            },
            {
              id: 'click_connect',
              title: t`Start Google Drive sign-in`,
              actor: 'person',
              detail: t`Click Connect on the Google Drive row, or Shift-click to use your own browser.`,
              visual: {
                kind: 'image',
                uri: 'artifact://artifact_settings_step_2',
                marks: [
                  { shape: 'box', x: 0.28, y: 0.18, w: 0.67, h: 0.14, label: t`Google Drive` },
                  { shape: 'point', x: 0.88, y: 0.25, label: t`Connect` },
                ],
              },
            },
            {
              id: 'use_source',
              title: t`Ask ${ph({ agent: vocab.agent })} to use the connected source`,
              actor: 'person',
              detail: t`Once the row shows Connected, press Use to send Google Drive to the conversation.`,
              visual: {
                kind: 'image',
                uri: 'artifact://artifact_settings_step_3',
                marks: [
                  {
                    shape: 'arrow',
                    x: 0.56,
                    y: 0.27,
                    toX: 0.85,
                    toY: 0.25,
                    label: t`Press Use`,
                  },
                ],
              },
            },
          ],
        },
      ];
    case 'clio.metric.v1':
      return root({
        id: 'demo',
        component: name,
        label: t`Events reviewed`,
        value: 500,
        unit: 'events',
        trend: 'up',
      });
    case 'clio.status.v1':
      return root({
        id: 'demo',
        component: name,
        label: t`Quality review`,
        state: 'running',
        detail: t`Checking station coverage`,
      });
    case 'clio.progress.v1':
      return root({
        id: 'demo',
        component: name,
        label: t`Records processed`,
        value: 68,
        max: 100,
        state: 'running',
        detail: '68 of 100 complete',
      });
    case 'clio.callout.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Review before publishing`,
        severity: 'warning',
        body: t`Three stations have incomplete observations.`,
      });
    case 'clio.action-card.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Review the data`,
        body: t`Choose the next step for this station report.`,
        severity: 'info',
        actions: [
          { label: t`Open report`, action: action('gallery.open-report') },
          { label: t`Compare stations`, action: action('gallery.compare-stations') },
        ],
      });
    case 'clio.approval.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Publish the report?`,
        reason: t`This will make the checked results available to the team.`,
        risk: 'low',
        actions: [
          { label: t`Approve`, action: action('gallery.approve') },
          { label: t`Keep reviewing`, action: action('gallery.keep-reviewing') },
        ],
      });
    case 'clio.workflow.v1':
      return root({
        id: 'demo',
        component: name,
        nodes: [
          { id: 'collect', label: t`Collect`, state: 'completed' },
          { id: 'check', label: t`Check quality`, state: 'running' },
          { id: 'publish', label: t`Publish`, state: 'pending' },
        ],
        edges: [
          { source: 'collect', target: 'check' },
          { source: 'check', target: 'publish' },
        ],
      });
    case 'clio.code.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`Station summary`,
        language: 'python',
        code: 'stations = ["Berkeley", "Fresno", "Reno"]\nfor station in stations:\n    print(station)',
      });
    case 'clio.diff.v1':
      return root({
        id: 'demo',
        component: name,
        path: 'analysis.py',
        diff: '@@ -1,2 +1,3 @@\n stations = load_stations()\n+stations = filter_quality(stations)\n print(len(stations))',
      });
    case 'clio.mermaid.v1':
      return root({
        id: 'demo',
        component: name,
        title: t`From observation to report`,
        source: 'flowchart LR\n  A[Collect] --> B[Review]\n  B --> C[Publish]',
      });
    case 'clio.artifact.v1':
      return root({
        id: 'demo',
        component: name,
        name: 'vertical-displacement.png',
        uri: 'artifact://artifact_plot',
        mediaType: 'image/png',
        size: 50870,
      });
    case 'clio.slider.v1':
      return root({
        id: 'demo',
        component: name,
        label: t`Depth interval`,
        min: 0,
        max: 30,
        step: 0.5,
        range: true,
        value: [2, 12],
        unit: 'km',
      });
    default:
      return root({
        id: 'demo',
        component: 'Text',
        text: t`This view needs a registered artifact in a connected ${agent} workspace.`,
      });
  }
}
